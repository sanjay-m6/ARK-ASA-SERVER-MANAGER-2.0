//! Streaming, self-describing backups. No completed archive is exposed until
//! the central directory, payloads, per-file hashes and outer digest verify.
use crate::models::{Backup, BackupOptions, BackupType, RestoreOptions};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

mod restore;
pub(crate) use restore::commit_files;
pub struct BackupService;
pub(crate) const CATEGORIES: [&str; 4] = ["SavedArks", "Config", "Mods", "clusters"];
const MANIFEST: &str = "asm-manifest.json";
type Files = BTreeMap<String, Fingerprint>;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(crate) struct Fingerprint {
    pub(crate) size: u64,
    pub(crate) sha256: String,
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u32,
    server_id: i64,
    files: Files,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Roots(pub [PathBuf; 4]);

impl Roots {
    pub fn local(base: &Path, ase: bool) -> Self {
        let saved = base.join("ShooterGame/Saved");
        let platform = crate::platform::Platform::server_config_subdir(base, if ase {"ASE"} else {"ASA"});
        let mut config = saved.join("Config").join(platform);
        if !config.exists() && saved.join("Config/WindowsServer").is_dir() {
            config = saved.join("Config/WindowsServer");
        }
        Self([saved.join("SavedArks"), config, base.join(if ase {
            "ShooterGame/Content/Mods"
        } else { "ShooterGame/Binaries/Win64/ShooterGame/Mods" }), saved.join("clusters")])
    }

    pub fn available(&self) -> Result<[bool; 4],String> {
        let mut flags = [false; 4];
        for (i,path) in self.0.iter().enumerate() {
            if path.try_exists().map_err(err)? {
                flags[i] = !inventory(path)?.is_empty();
            }
        }
        Ok(flags)
    }
}

pub(crate) fn err(e: impl std::fmt::Display) -> String { e.to_string() }

fn inventory(root: &Path) -> Result<Vec<PathBuf>, String> {
    let mut paths = Vec::new();
    for item in walkdir::WalkDir::new(root).follow_root_links(false) {
        let item = item.map_err(err)?;
        if item.path_is_symlink() || !(item.file_type().is_file() || item.file_type().is_dir()) {
            return Err("Backup source contains a link or unsupported file".into());
        }
        if item.file_type().is_file() {
            paths.push(item.into_path());
        }
    }
    paths.sort();
    Ok(paths)
}

fn stream(mut src: impl Read, mut dst: impl Write) -> Result<Fingerprint, String> {
    let mut buf = vec![0u8; 128 * 1024];
    let mut digest = Sha256::new();
    let mut size = 0;
    loop {
        let n = src.read(&mut buf).map_err(err)?;
        if n == 0 { break; }
        digest.update(&buf[..n]);
        dst.write_all(&buf[..n]).map_err(err)?;
        size += n as u64;
    }
    Ok(Fingerprint { size, sha256: hex::encode(digest.finalize()) })
}

pub(crate) fn fingerprint(path: &Path) -> Result<Fingerprint, String> {
    stream(File::open(path).map_err(err)?, std::io::sink())
}

pub(crate) fn check_relative(name: &str) -> Result<(),String> {
    if name.is_empty() || name.contains([':', '\0', '\\']) || name.split('/').any(|s| {
        s.is_empty() || s.ends_with(['.', ' ']) || s == ".." || s == "."
    }) {
        return Err("Unsafe or ambiguous archive entry".into());
    }
    Ok(())
}

pub(crate) fn category_flags(names: impl Iterator<Item=impl AsRef<str>>) -> [bool; 4] {
    let mut flags = [false;4];
    for name in names {
        if let Some((cat,_)) = name.as_ref().split_once('/') {
            if let Some(i) = CATEGORIES.iter().position(|s| *s == cat) { flags[i] = true; }
        }
    }
    flags
}

pub(crate) fn selected(o: &RestoreOptions) -> [bool;4] {
    [o.restore_saves,o.restore_configs,o.restore_mods,o.restore_cluster]
}

pub(crate) fn options(flags: [bool;4]) -> BackupOptions {
    BackupOptions {include_saves:flags[0],include_configs:flags[1],include_mods:flags[2],include_cluster:flags[3],compression_level:6}
}

impl BackupService {
    pub fn create_backup(server_path:&Path, backup_dir:&Path, id:i64, kind:BackupType, opts:&BackupOptions) -> Result<Backup,String> {
        Self::create_at(&Roots::local(server_path,false),backup_dir,id,kind,opts)
    }

    pub(crate) fn create_at(roots:&Roots, dir:&Path, id:i64, kind:BackupType, opts:&BackupOptions) -> Result<Backup,String> {
        let requested = [opts.include_saves, opts.include_configs, opts.include_mods, opts.include_cluster];
        if !requested.contains(&true) { return Err("No backup categories selected".into()); }
        fs::create_dir_all(dir).map_err(err)?;
        let path = dir.join(format!("backup_{}_{}_{:016x}.zip",id,chrono::Utc::now().format("%Y%m%d_%H%M%S"),rand::random::<u64>()));
        let partial = path.with_extension("partial");
        let file = File::create_new(&partial).map_err(err)?;
        let result = (|| {
            let mut zip = ZipWriter::new(file);
            let opt = SimpleFileOptions::default().compression_method(if opts.compression_level==0 {
                CompressionMethod::Stored
            } else { CompressionMethod::Deflated }).large_file(true);
            let mut files = Files::new();
            let mut sources = HashSet::new();
            for (index,cat) in CATEGORIES.iter().enumerate() {
                if !requested[index] { continue; }
                let root=&roots.0[index];
                let real=root.canonicalize().map_err(|e|format!("Missing or unreadable {cat}: {e}"))?;
                if dir.canonicalize().map_err(err)?.starts_with(&real) || !sources.insert(real) {
                    return Err(format!("Overlapping backup source or destination for {cat}"));
                }
                let paths = inventory(root)?;
                if paths.is_empty() {return Err(format!("Empty required backup category: {cat}"));}
                for entry in paths {
                    let rel=entry.strip_prefix(root).map_err(err)?.to_str().ok_or("Invalid file name")?.replace('\\',"/");
                    check_relative(&rel)?;
                    let name=format!("{cat}/{rel}");
                    zip.start_file(&name,opt).map_err(err)?;
                    let mut input=File::open(&entry).map_err(err)?;
                    let before=input.metadata().map_err(err)?;
                    let fp=stream(&mut input,&mut zip)?;
                    if before.len()!=fp.size || before.modified().ok()!=input.metadata().map_err(err)?.modified().ok() {
                        return Err(format!("File changed during backup: {name}. Retry after saving."));
                    }
                    files.insert(name,fp);
                }
            }
            zip.start_file(MANIFEST,SimpleFileOptions::default()).map_err(err)?;
            serde_json::to_writer(&mut zip,&Manifest{version:1,server_id:id,files}).map_err(err)?;
            zip.finish().map_err(err)?.sync_all().map_err(err)?;
            let fp=fingerprint(&partial)?;
            Self::inspect(&partial,Some(id),Some(&fp.sha256),Some(requested),false)?;
            fs::rename(&partial,&path).map_err(err)?;
            Ok(Backup{id:0,server_id:id,backup_type:kind,file_path:path,size:fp.size as i64,
                includes_configs:requested[1],includes_mods:requested[2],includes_saves:requested[0],includes_cluster:requested[3],
                verified:true,label:None,notes:None,is_protected:false,status:"completed".into(),
                hash:Some(fp.sha256),created_at:chrono::Utc::now().to_rfc3339()})
        })();
        if result.is_err() { let _=fs::remove_file(partial); }
        result
    }

    pub(crate) fn inspect(path:&Path,id:Option<i64>,expected_hash:Option<&str>,expected_categories:Option<[bool;4]>,allow_legacy:bool) -> Result<(Files,bool),String> {
        if !path.try_exists().map_err(err)? {return Err("Backup file missing".into());}
        if let Some(expected)=expected_hash {
            if !fingerprint(path)?.sha256.eq_ignore_ascii_case(expected) {return Err("Corrupt archive: backup hash mismatch".into());}
        }
        let mut archive=ZipArchive::new(File::open(path).map_err(err)?).map_err(|e|format!("Corrupt ZIP: {e}"))?;
        let mut manifest:Option<Manifest>=None;
        let mut files=Files::new();
        let mut keys=HashSet::new();
        for i in 0..archive.len() {
            let mut file=archive.by_index(i).map_err(err)?;
            let name=file.name().replace('\\',"/");
            check_relative(name.trim_end_matches('/'))?;
            if file.is_dir() {continue;}
            if file.is_symlink() || !keys.insert(name.to_lowercase()) {return Err("Invalid or duplicate file in backup".into());}
            if name==MANIFEST {
                if file.size()>64*1024*1024 {return Err("Backup manifest too large".into());}
                manifest=Some(serde_json::from_reader(&mut file).map_err(err)?);
                continue;
            }
            let (cat,_) = name.split_once('/').ok_or("Unexpected backup entry")?;
            if !CATEGORIES.contains(&cat) {return Err(format!("Unknown backup category: {cat}"));}
            let fp=stream(&mut file,std::io::sink()).map_err(|e|format!("Corrupt ZIP entry: {e}"))?;
            if fp.size!=file.size(){return Err("Archive size mismatch".into());}
            files.insert(name,fp);
        }
        if files.is_empty(){return Err("Empty archive: no backup files".into());}
        let legacy=manifest.is_none();
        if let Some(m)=manifest {
            if m.version!=1 || id.is_some_and(|id|id!=m.server_id) || m.files!=files {
                return Err("Manifest mismatch: wrong server or corrupt files".into());
            }
        } else if !allow_legacy {return Err("Legacy archive has no manifest and remains unverified".into());}
        if expected_categories.is_some_and(|c|category_flags(files.keys())!=c) {
            return Err("Backup coverage does not match expected categories".into());
        }
        Ok((files,legacy))
    }

    pub fn verify_backup(path:&Path)->Result<bool,String>{
        Self::inspect(path,None,None,None,false).map(|_|true)
    }

    pub fn get_backup_contents(path:&Path)->Result<Vec<String>,String>{
        Ok(Self::inspect(path,None,None,None,true)?.0.into_keys().collect())
    }

    pub fn get_backup_dir(base:&Path,id:i64)->PathBuf {
        base.join("backups").join(format!("server_{id}"))
    }
}

#[cfg(test)]
mod tests {
    use super::BackupService;
    use crate::models::{BackupOptions, BackupType};

    #[test]
    fn streaming_backup_create_verify_and_list_roundtrip() {
        let root = std::env::temp_dir().join(format!("ark_backup_svc_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let server_dir = root.join("server");
        let saved_dir = server_dir.join("ShooterGame/Saved");
        let cfg_dir = saved_dir.join("Config/WindowsServer");
        let backup_dir = root.join("backups");
        std::fs::create_dir_all(&cfg_dir).unwrap();
        std::fs::write(cfg_dir.join("GameUserSettings.ini"), b"[ServerSettings]\n").unwrap();
        std::fs::create_dir_all(saved_dir.join("SavedArks")).unwrap();
        std::fs::write(saved_dir.join("SavedArks/TheIsland.ark"), vec![42u8; 4096]).unwrap();

        let backup = BackupService::create_backup(
            &server_dir,
            &backup_dir,
            1,
            BackupType::Manual,
            &BackupOptions::default(),
        )
        .unwrap();
        assert!(backup.size > 0);
        assert!(BackupService::verify_backup(&backup.file_path).unwrap());

        let contents = BackupService::get_backup_contents(&backup.file_path).unwrap();
        assert!(contents.iter().any(|c| c.contains("GameUserSettings.ini")));
        assert!(contents.iter().any(|c| c.contains("TheIsland.ark")));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn offline_auto_backup_extracts_intact_and_missing_source_preserves_prior_archive() {
        let root = std::env::temp_dir().join(format!("ark_offline_auto_test_{}", rand::random::<u64>()));
        let server_dir = root.join("server");
        let saved_arks = server_dir.join("ShooterGame/Saved/SavedArks");
        let cfg_dir = server_dir.join("ShooterGame/Saved/Config/WindowsServer");
        let backup_dir = root.join("backups");
        let extract_dir = root.join("extracted");

        std::fs::create_dir_all(&saved_arks).unwrap();
        std::fs::create_dir_all(&cfg_dir).unwrap();
        let world_bytes = b"persisted-offline-world-state-v525";
        let cfg_bytes = b"[ServerSettings]\nSessionName=OfflineFixture\n";
        std::fs::write(saved_arks.join("TheIsland_WP.ark"), world_bytes).unwrap();
        std::fs::write(saved_arks.join("12345.arkprofile"), b"player-profile").unwrap();
        std::fs::write(saved_arks.join("tribe1.arktribe"), b"tribe-data").unwrap();
        std::fs::write(cfg_dir.join("GameUserSettings.ini"), cfg_bytes).unwrap();

        let opts = BackupOptions {
            include_saves: true,
            include_configs: true,
            include_mods: false,
            include_cluster: false,
            compression_level: 6,
        };
        let first = BackupService::create_backup(&server_dir, &backup_dir, 7, BackupType::Auto, &opts)
            .expect("offline auto backup must succeed");
        assert!(first.verified);
        assert!(matches!(first.backup_type, BackupType::Auto));

        // Extract archive and confirm exact payload integrity
        let mut archive = zip::ZipArchive::new(std::fs::File::open(&first.file_path).unwrap()).unwrap();
        archive.extract(&extract_dir).unwrap();
        assert_eq!(
            std::fs::read(extract_dir.join("SavedArks/TheIsland_WP.ark")).unwrap(),
            world_bytes
        );
        assert_eq!(
            std::fs::read(extract_dir.join("Config/GameUserSettings.ini")).unwrap(),
            cfg_bytes
        );
        assert_eq!(
            std::fs::read(saved_arks.join("TheIsland_WP.ark")).unwrap(),
            world_bytes,
            "original source save must remain untouched"
        );

        // Missing source directory must fail cleanly without leaving .partial files or removing prior valid archive
        let broken_server = root.join("missing_server");
        let err = BackupService::create_backup(&broken_server, &backup_dir, 7, BackupType::Auto, &opts)
            .unwrap_err();
        assert!(err.contains("Missing or unreadable"), "unexpected error: {err}");
        assert!(first.file_path.exists(), "previous valid backup must survive failed backup attempt");
        let leftovers: Vec<_> = std::fs::read_dir(&backup_dir)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "partial"))
            .collect();
        assert!(leftovers.is_empty(), "failed backup must clean up .partial temp artifacts");

        let _ = std::fs::remove_dir_all(&root);
    }
}
