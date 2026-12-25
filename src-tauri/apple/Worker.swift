import Foundation
import NaturalLanguage
#if canImport(FoundationModels)
import FoundationModels
#endif

struct Request: Decodable {
    let op: String
    let language: String?
    let instructions: String?
    let text: String?
    let inputs: [String]?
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

    static func main() async {
        do {
            let r=try JSONDecoder().decode(Request.self,from:FileHandle.standardInput.readDataToEndOfFile())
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
