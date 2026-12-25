import Foundation
import NaturalLanguage
#if canImport(Translation) && compiler(>=6.2)
import Translation
#endif

// A separate, line-framed mode of the bundled helper. No files, downloads,
// model prompts or document identifiers are involved in this protocol.
private struct Selection: Decodable {
    struct Span: Decodable {
        let text: String
        let replacement: String?
    }
    let target: String
    let spans: [Span]
    var original: String { spans.map(\.text).joined() }
}

#if canImport(Translation) && compiler(>=6.2)
@available(macOS 26.0, *)
private final class InstalledTranslator {
    // Keep at most the two strategies for the current language pair.
    private var pair = ""
    private var sessions: [Bool: TranslationSession] = [:]

    private func sourceLanguage(_ text: String, englishTerm: Bool) -> String {
        // Avoid classifying isolated English technical words as another
        // Latin-script language. Include kana when identifying Japanese.
        if text.range(of: #"[ぁ-ヿ]"#, options: .regularExpression) != nil { return "ja" }
        if text.range(of: #"[一-鿿]"#, options: .regularExpression) != nil {
            return NLLanguageRecognizer.dominantLanguage(for: text) == .traditionalChinese
                ? "zh-Hant" : "zh-Hans"
        }
        // A matched English compound is stronger evidence than a unit like Å.
        if englishTerm { return "en" }
        if text.split(whereSeparator: \.isWhitespace).count <= 4,
           text.range(of: #"[A-Za-z]"#, options: .regularExpression) != nil { return "en" }
        return NLLanguageRecognizer.dominantLanguage(for: text)?.rawValue ?? "en"
    }

    private func session(_ from: String, _ to: String, fast: Bool) async throws -> TranslationSession {
        if pair != from + "/" + to {
            sessions.values.forEach { $0.cancel() }
            sessions.removeAll()
            pair = from + "/" + to
        }
        let source = Locale.Language(identifier: from)
        let target = Locale.Language(identifier: to)
        #if compiler(>=6.3)
        if #available(macOS 26.4, *) {
            for quick in [fast, !fast] {
                if let cached = sessions[quick] { return cached }
                let strategy: TranslationSession.Strategy = quick ? .lowLatency : .highFidelity
                let available = LanguageAvailability(preferredStrategy: strategy)
                guard await available.status(from: source, to: target) == .installed else { continue }
                let candidate = TranslationSession(installedSource: source, target: target,
                                                   preferredStrategy: strategy)
                if !candidate.canRequestDownloads, await candidate.isReady {
                    sessions[quick] = candidate
                    return candidate
                }
            }
            throw Problem("请在系统设置的「语言与地区」中下载对应的翻译语言。")
        }
        #endif
        if let cached = sessions[false] { return cached }
        let candidate = TranslationSession(installedSource: source, target: target)
        guard !candidate.canRequestDownloads, await candidate.isReady else {
            throw Problem("请在系统设置的「语言与地区」中下载对应的翻译语言。")
        }
        sessions[false] = candidate
        return candidate
    }

    func translate(_ request: Selection) async throws -> [String: String] {
        let text = request.original
        let hasTerms = request.spans.contains(where: { $0.replacement != nil })
        let from = sourceLanguage(text, englishTerm: hasTerms)
        if from == request.target {
            return ["text": text, "model": "原文与目标语言相同", "version": from]
        }
        let fast = text.count <= 64 && !text.contains(where: \.isWhitespace)
        let translator = try await session(from, request.target, fast: fast)
        var model = "Apple 翻译"
        let response: TranslationSession.Response
        do {
            #if compiler(>=6.3)
            if #available(macOS 26.4, *), from == "en", request.target == "zh-Hans",
               hasTerms {
                var input = AttributedString()
                for span in request.spans {
                    var part = AttributedString(span.replacement ?? span.text)
                    if span.replacement != nil { part.translation.skipsTranslation = true }
                    input.append(part)
                }
                response = try await translator.translate(input)
                model += " · 术语"
            } else {
                response = try await translator.translate(text)
            }
            #else
            response = try await translator.translate(text)
            #endif
        } catch {
            sessions.values.forEach { $0.cancel() }
            sessions.removeAll()
            throw Problem("本机翻译失败，请缩短选段或检查已下载的语言。")
        }
        guard !response.targetText.isEmpty else { throw Problem("本机没有返回译文。") }
        return ["text": response.targetText, "model": model, "version": pair]
    }
}
#endif

extension AppleWorker {
    static func translations() async {
        #if canImport(Translation) && compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let translator = InstalledTranslator()
            while let line = readLine() {
                do {
                    let selection = try JSONDecoder().decode(Selection.self, from: Data(line.utf8))
                    try encode(try await translator.translate(selection))
                } catch {
                    try? encode(["error": (error as? Problem)?.detail ?? "无法读取选段。"])
                }
                FileHandle.standardOutput.write(Data([10]))
            }
            return
        }
        #endif
        while readLine() != nil {
            try? encode(["error": "本机构建或系统不支持已安装语言的翻译，请使用 macOS 26 或更新版本。"])
            FileHandle.standardOutput.write(Data([10]))
        }
    }
}
