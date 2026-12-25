import Foundation
import NaturalLanguage
import ImageIO
import Vision
#if canImport(FoundationModels)
import FoundationModels
#endif

struct Request: Decodable {
    let op: String
    let language: String?
    let instructions: String?
    let text: String?
    let inputs: [String]?
    let image: String?
}

struct Problem: LocalizedError {
    let detail: String
    init(_ detail: String) {self.detail=detail}
    var errorDescription: String? {detail}
}

@main struct AppleWorker {
    static func encode(_ response: [String: Any]) throws {
        let data = try JSONSerialization.data(withJSONObject: response, options: [.sortedKeys])
        FileHandle.standardOutput.write(data)
    }

    static func embeddings(_ r: Request) throws {
        guard let inputs = r.inputs, !inputs.isEmpty, inputs.count<=256 else {throw Problem("向量批次无效")}
        let lang = NLLanguage(rawValue:r.language ?? "en")
        guard let model = NLEmbedding.sentenceEmbedding(for:lang) else {throw Problem("系统未安装该语言的句向量模型")}
        let vectors = try inputs.map { text -> [Float] in
            // Average short sentences, then L2-normalize once per document.
            let tokenizer = NLTokenizer(unit: .sentence)
            tokenizer.string = text
            var sum = [Double](repeating:0,count:model.dimension)
            var count=0
            tokenizer.enumerateTokens(in: text.startIndex..<text.endIndex) { range,_ in
                if let v=model.vector(for:String(text[range].prefix(1500))) {
                    for i in sum.indices {sum[i] += v[i]}
                    count += 1
                }
                return count<64
            }
            let norm = sqrt(sum.reduce(0){$0+$1*$1})
            guard count>0,norm>0,norm.isFinite else {throw Problem("未能生成有效向量")}
            return sum.map{Float($0/norm)}
        }
        try encode(["vectors":vectors,"dimension":model.dimension,"model":"apple.nl.sentence."+lang.rawValue,
                    "version":"\(model.revision).mean1","dtype":"float32","normalization":"l2"])
    }

    // Vision operates entirely on the rendered page. No PDF, file name,
    // application data path or external tool is given to the OCR service.
    static func recognize(_ r: Request) throws {
        guard let image = r.image, image.utf8.count <= 6 * 1024 * 1024,
              let data = Data(base64Encoded:image),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString:Any],
              let w = properties[kCGImagePropertyPixelWidth] as? Int,
              let h = properties[kCGImagePropertyPixelHeight] as? Int,
              (1...2600).contains(w), (1...2600).contains(h),
              let page = CGImageSourceCreateImageAtIndex(source, 0, nil)
        else {throw Problem("识别图像过大或无法读取")}
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        request.minimumTextHeight = 0.004
        let available = try request.supportedRecognitionLanguages()
        let preferred = ["en-US","zh-Hans","zh-Hant","ja-JP"].filter(available.contains)
        if !preferred.isEmpty {request.recognitionLanguages = preferred}
        request.automaticallyDetectsLanguage = true
        try VNImageRequestHandler(cgImage: page, options: [:]).perform([request])
        let lines = (request.results ?? []).compactMap { observation -> String? in
            guard let candidate = observation.topCandidates(1).first,
                  candidate.confidence >= 0.35 else {return nil}
            return candidate.string
        }
        try encode(["engine":"Apple Vision", "text":lines.joined(separator:"\n")])
    }

    static func main() async {
        if CommandLine.arguments.dropFirst().elementsEqual(["--translate"]) {
            await translations()
            return
        }
        do {
            let r=try JSONDecoder().decode(Request.self,from:FileHandle.standardInput.readDataToEndOfFile())
            if r.op=="recognize" {try recognize(r);return}
            if r.op=="embed" {try embeddings(r); return}
            #if canImport(FoundationModels)
            if #available(macOS 26.0, *) {
                let model=SystemLanguageModel.default
                guard case .available=model.availability else { throw Problem("Apple Intelligence 当前不可用，请检查系统语言、模型下载和设置") }
                if r.op=="probe" {try encode(["available":true]);return}
                guard r.op=="generate",let text=r.text,let instructions=r.instructions else {throw Problem("请求无效")}
                let session=LanguageModelSession(model:model,instructions:instructions)
                let output=try await session.respond(to:text,options:GenerationOptions(sampling:.greedy,maximumResponseTokens:850))
                try encode(["text":output.content,"model":"Apple Foundation Models","version":ProcessInfo.processInfo.operatingSystemVersionString])
                return
            }
            #endif
            throw Problem("本机系统未提供 Foundation Models")
        } catch {
            try? encode(["error":error.localizedDescription])
        }
    }
}
