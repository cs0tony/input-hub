// The exact same file allowlist and byte limits apply to directories and ZIPs.
// Never extract a user-supplied path directly into the installed plugin tree.
use super::{json_file, Manifest, Profile};
use std::{
    collections::BTreeMap,
    fs,
    io::{Cursor, Read, Seek},
    path::Path,
};
use zip::ZipArchive;

pub type Files = BTreeMap<String, Vec<u8>>;
const MAX_FILE: u64 = 12 * 1024 * 1024;
const MAX_SIZE: usize = 64 * 1024 * 1024;
const MAX_FILES: usize = 2048;

fn path_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 240
        && s.split('/').count() <= 12
        && s.split('/').all(|p| {
            !p.is_empty()
                && !p.starts_with('.')
                && !p.ends_with(['.', ' '])
                && !p.contains([':', '\\', '<', '>', '|', '?', '*', '"'])
                && !p.chars().any(char::is_control)
                && !matches!(
                    p.split('.').next().unwrap().to_ascii_uppercase().as_str(),
                    "CON"
                        | "PRN"
                        | "AUX"
                        | "NUL"
                        | "COM1"
                        | "COM2"
                        | "COM3"
                        | "COM4"
                        | "COM5"
                        | "COM6"
                        | "COM7"
                        | "COM8"
                        | "COM9"
                        | "LPT1"
                        | "LPT2"
                        | "LPT3"
                        | "LPT4"
                        | "LPT5"
                        | "LPT6"
                        | "LPT7"
                        | "LPT8"
                        | "LPT9"
                )
        })
}

fn metadata(name: &str) -> bool {
    name.starts_with("__MACOSX/") || name.rsplit('/').next() == Some(".DS_Store")
}

#[derive(Default)]
struct Reader {
    files: Files,
    seen: std::collections::HashSet<String>,
    total: usize,
}

impl Reader {
    fn add(&mut self, key: String, input: impl Read) -> Result<(), String> {
        if self.files.len() >= MAX_FILES || !path_ok(&key) || !self.seen.insert(key.to_lowercase())
        {
            return Err(format!("Invalid, duplicate or excessive file path: {key}"));
        }
        let mut data = Vec::new();
        input
            .take(MAX_FILE + 1)
            .read_to_end(&mut data)
            .map_err(err)?;
        self.total += data.len();
        if data.len() > MAX_FILE as usize || self.total > MAX_SIZE {
            return Err(format!("Plugin resource exceeds size limit: {key}"));
        }
        if key.ends_with(".json") {
            serde_json::from_slice::<serde::de::IgnoredAny>(&data)
                .map_err(|e| format!("{key}: {e}"))?;
        } else if !(key.ends_with(".png") && data.starts_with(b"\x89PNG\r\n\x1a\n")) {
            return Err(format!("Expected JSON or PNG resource: {key}"));
        }
        self.files.insert(key, data);
        Ok(())
    }

    fn directory(&mut self, dir: &Path, prefix: &str) -> Result<(), String> {
        for entry in fs::read_dir(dir).map_err(err)? {
            let entry = entry.map_err(err)?;
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| "Invalid UTF-8 file name")?;
            if name == ".DS_Store"
                || (prefix.is_empty()
                    && matches!(name.as_str(), ".disabled" | ".origin.json" | ".origin.tmp"))
            {
                continue;
            }
            let key = format!("{prefix}{name}");
            let kind = entry.file_type().map_err(err)?;
            if kind.is_dir() && path_ok(&key) {
                self.directory(&entry.path(), &format!("{key}/"))?;
            } else if kind.is_file() {
                self.add(key, fs::File::open(entry.path()).map_err(err)?)?;
            } else {
                return Err(format!("Invalid directory or link: {key}"));
            }
        }
        Ok(())
    }
}

pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn load(path: &Path) -> Result<Files, String> {
    let meta = fs::symlink_metadata(path).map_err(err)?;
    if meta.is_dir() {
        if path.join("manifest.json").is_file()
            && [".git", "README.md", ".github"]
                .iter()
                .any(|name| path.join(name).exists())
        {
            return from_source(|reader, key| {
                let mut file = path.to_path_buf();
                for part in key.split('/') {
                    file.push(part);
                    if fs::symlink_metadata(&file).map_err(err)?.is_symlink() {
                        return Err(format!("Invalid link: {key}"));
                    }
                }
                if !file.is_file() {
                    return Err(format!("Missing plugin file: {key}"));
                }
                reader.add(key.into(), fs::File::open(file).map_err(err)?)
            });
        }
        let mut reader = Reader::default();
        reader.directory(path, "")?;
        unwrap_folder(reader.files)
    } else if meta.is_file() && meta.len() <= MAX_SIZE as u64 {
        archive(fs::File::open(path).map_err(err)?, false)
    } else {
        Err("Expected a plugin directory or ZIP (up to 64 MiB)".into())
    }
}

// Repository archives can contain docs, tests and build scripts. Read only the
// manifest's transitive resources, never extract the whole tree to disk.
fn from_source(
    mut read: impl FnMut(&mut Reader, &str) -> Result<(), String>,
) -> Result<Files, String> {
    let mut reader = Reader::default();
    let mut fetch = |reader: &mut Reader, path: &str| {
        if !path_ok(path) {
            return Err(format!("Invalid plugin path: {path}"));
        }
        if !reader.files.contains_key(path) {
            read(reader, path)?;
        }
        Ok(())
    };
    fetch(&mut reader, "manifest.json")?;
    let manifest: Manifest = json_file(&reader.files, "manifest.json")?;
    manifest.validate()?;
    for device in manifest.devices {
        fetch(&mut reader, &device)?;
        let profile: Profile = json_file(&reader.files, &device)?;
        for path in [
            Some(profile.features),
            Some(profile.layout),
            profile.protocol,
            profile.catalog,
            profile.default_keymap,
            profile.image,
            profile.background,
        ]
        .into_iter()
        .flatten()
        {
            fetch(&mut reader, &path)?;
        }
    }
    Ok(reader.files)
}

pub(super) fn download(bytes: Vec<u8>, source: bool) -> Result<Files, String> {
    if bytes.len() > MAX_SIZE {
        return Err("Plugin archive exceeds 64 MiB".into());
    }
    archive(Cursor::new(bytes), source)
}

fn archive(input: impl Read + Seek, source: bool) -> Result<Files, String> {
    let mut zip = ZipArchive::new(input).map_err(err)?;
    if zip.len() > MAX_FILES * 2 {
        return Err("Too many archive entries".into());
    }
    if source {
        let mut names = zip.file_names().filter(|name| {
            *name == "manifest.json"
                || (name.ends_with("/manifest.json") && name.matches('/').count() == 1)
        });
        let name = names
            .next()
            .ok_or("Missing repository root manifest.json")?;
        let prefix = name.strip_suffix("manifest.json").unwrap().to_owned();
        if names.next().is_some() || (!prefix.is_empty() && !path_ok(prefix.trim_end_matches('/')))
        {
            return Err("Invalid repository root".into());
        }
        drop(names);
        return from_source(|reader, key| {
            let entry = zip
                .by_name(&format!("{prefix}{key}"))
                .map_err(|_| format!("Missing plugin file: {key}"))?;
            if entry.is_symlink() || entry.is_dir() {
                return Err(format!("Invalid ZIP entry: {key}"));
            }
            reader.add(key.into(), entry)
        });
    }
    let mut reader = Reader::default();
    for i in 0..zip.len() {
        let entry = zip.by_index(i).map_err(err)?;
        let name = entry.name().to_string();
        if metadata(&name) {
            continue;
        }
        if entry.is_symlink() || !path_ok(name.trim_end_matches('/')) {
            return Err(format!("Invalid ZIP entry: {name}"));
        }
        if entry.is_dir() {
            continue;
        }
        reader.add(name, entry)?;
    }
    unwrap_folder(reader.files)
}

fn unwrap_folder(files: Files) -> Result<Files, String> {
    if files.contains_key("manifest.json") {
        return Ok(files);
    }
    // Finder's “Compress folder” wraps the manifest and its siblings in one directory.
    let wrapper = files
        .keys()
        .find_map(|name| name.strip_suffix("/manifest.json"))
        .filter(|s| !s.contains('/'))
        .ok_or("Missing manifest.json")?;
    let prefix = format!("{wrapper}/");
    files
        .into_iter()
        .map(|(name, data)| {
            let key = name.strip_prefix(&prefix).ok_or("Multiple plugin roots")?;
            Ok((key.to_owned(), data))
        })
        .collect()
}

pub fn write(path: &Path, files: &Files) -> Result<(), String> {
    fs::create_dir(path).map_err(err)?;
    for (name, bytes) in files {
        let file = path.join(name);
        fs::create_dir_all(file.parent().unwrap()).map_err(err)?;
        fs::write(file, bytes).map_err(err)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_portable_relative_paths() {
        for n in [
            "../host",
            "foo/../outside",
            "/root",
            "C:/test",
            "path\\foo",
            "./test",
            "host:stream",
            "a/CON.txt",
        ] {
            assert!(!path_ok(n), "{n}");
        }
        assert!(path_ok("layouts/keyboard.json"));
    }
    #[test]
    fn duplicate_and_executable_entries_are_rejected() {
        let mut r = Reader::default();
        r.add("a.json".into(), b"{}".as_slice()).unwrap();
        assert!(r.add("A.json".into(), b"{}".as_slice()).is_err());
        assert!(r.add("app.js".into(), b"x".as_slice()).is_err());
    }
}
