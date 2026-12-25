fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").unwrap() == "macos" {
        println!("cargo:rerun-if-changed=apple/Worker.swift");
        println!("cargo:rerun-if-changed=apple/Translation.swift");
        let target = std::env::var("TARGET").unwrap();
        let arch = if target.starts_with("aarch64") {
            "arm64"
        } else {
            "x86_64"
        };
        let dest = format!("binaries/adatom-apple-{target}");
        std::fs::create_dir_all("binaries").unwrap();
        let status = std::process::Command::new("xcrun")
            .args([
                "swiftc",
                "-parse-as-library",
                "-O",
                "-target",
                &format!("{arch}-apple-macosx13.0"),
                "-module-cache-path",
                &std::env::var("OUT_DIR").unwrap(),
                "apple/Worker.swift",
                "apple/Translation.swift",
                "-o",
                &dest,
            ])
            .status()
            .expect("swiftc is required for macOS local ML");
        assert!(status.success(), "failed to build macOS model helper");
    }
    tauri_build::build()
}
