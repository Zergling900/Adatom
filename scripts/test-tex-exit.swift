// After a full synthetic QA build, quit only the newly launched diagnostic
// process while TeX is still writing. Never select a window by title or name.
import AppKit
import Foundation

enum Failure: Error {
    case missingQA, noBuild, unsafeDirectory, wrongProcess, quitDeclined, exitFailed, leftovers
}

let fm = FileManager.default
let bundle = URL(fileURLWithPath: fm.currentDirectoryPath)
    .appendingPathComponent("target/debug/bundle/macos/Adatom QA.app")
    .resolvingSymlinksInPath()
let identifier = "io.github.zergling900.adatom.qa"
func exerciseExit() throws {
    guard let qa = Bundle(url: bundle), qa.bundleIdentifier == identifier,
          let binary = qa.executableURL else { throw Failure.missingQA }
    let root = fm.temporaryDirectory.appendingPathComponent("adatom-check-" + UUID().uuidString)
    let temp = root.appendingPathComponent("scratch")
    for dir in [root, temp] {
        try fm.createDirectory(at: dir, withIntermediateDirectories: false,
                               attributes: [.posixPermissions: 0o700])
    }
    let child = Process()
    defer {
        if !child.isRunning { try? fm.removeItem(at: root) }
    }
    var env = ProcessInfo.processInfo.environment
    env["ADATOM_TEST_HOME"] = root.path
    env["ADATOM_DIAGNOSTIC"] = "first"
    env["ADATOM_TEST_BACKUP"] = nil
    env["ADATOM_QA_ALL_PAGES"] = nil
    env["TMPDIR"] = temp.path
    child.environment = env
    child.executableURL = binary
    child.arguments = ["--adatom-fixture-window"]
    child.standardInput = FileHandle.nullDevice
    try child.run()
    let end = Date().addingTimeInterval(180)
    func stages() throws -> [URL] {
        try fm.contentsOfDirectory(at: temp, includingPropertiesForKeys: nil)
            .filter { $0.lastPathComponent.hasPrefix("adatom-tex-") }
    }
    while child.isRunning && Date() < end {
        // Observing the log as well as the two inputs rules out an index lookup.
        if let stage = try stages().first(where: { dir in
            ["main.log", "main.tex", "references.bib"].allSatisfy {
                fm.fileExists(atPath: dir.appendingPathComponent($0).path)
            }
        }) {
            let attrs = try fm.attributesOfItem(atPath: stage.path)
            guard (attrs[.posixPermissions] as? NSNumber)?.intValue == 0o700 else {
                throw Failure.unsafeDirectory
            }
            guard let app = NSRunningApplication(processIdentifier: child.processIdentifier),
                  app.bundleIdentifier == identifier, app.bundleURL?.resolvingSymlinksInPath().path == bundle.path,
                  child.isRunning else { throw Failure.wrongProcess }
            let start = Date()
            guard app.terminate() else { throw Failure.quitDeclined }
            while child.isRunning && Date().timeIntervalSince(start) < 10 {
                RunLoop.current.run(until: Date().addingTimeInterval(0.02))
            }
            guard !child.isRunning, child.terminationReason == .exit,
                  child.terminationStatus == 0 else { throw Failure.exitFailed }
            guard try stages().isEmpty else { throw Failure.leftovers }
            print("PASS / private TeX workspace, graceful quit during compilation, zero workspaces left")
            return
        }
        RunLoop.current.run(until: Date().addingTimeInterval(0.01))
    }
    throw Failure.noBuild
}
do {
    try exerciseExit()
} catch {
    print("FAIL / \(error)")
    exit(1)
}
