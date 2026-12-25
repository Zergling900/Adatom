//! Portable paths shared by internal manuscript records and user-selected folders.
fn segment(s: &str) -> bool {
    if s.is_empty()
        || s.starts_with(['.', ' '])
        || s.ends_with([' ', '.'])
        || s.len() > 240
        || s.chars().any(|c| {
            c.is_control()
                || "\\/:*?\"<>|".contains(c)
                || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
    {
        return false;
    }
    let lower = s.to_ascii_lowercase();
    let stem = lower.split('.').next().unwrap_or("").trim_end();
    !matches!(
        stem,
        "aux"
            | "prn"
            | "nul"
            | "con"
            | "conin$"
            | "conout$"
            | "credentials"
            | "passwords"
            | "secrets"
            | "token"
            | "private_key"
            | "id_rsa"
            | "id_ed25519"
            | "node_modules"
            | "target"
            | "__pycache__"
            | "sync-key-v1"
            | "zotero"
    ) && !["com", "lpt"].iter().any(|p| {
        stem.strip_prefix(p)
            .is_some_and(|v| v.chars().count() == 1 && v.chars().all(|c| c.is_numeric()))
    }) && !lower.split('.').any(|v| {
        matches!(
            v,
            "db" | "db3"
                | "sqlite"
                | "sqlite3"
                | "pem"
                | "key"
                | "p12"
                | "age"
                | "sealed"
                | "env"
                | "kdbx"
        )
    })
}
pub fn valid_project_path(name: &str) -> bool {
    name.len() <= 900 && name.split('/').count() <= 24 && name.split('/').all(segment)
}
