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

// Only a changing source is retryable. I/O errors, unsafe paths, failed
// verification and cleanup failures are terminal; they must never be hidden.
#[derive(Debug)]
enum BackupAttemptError {
    SourceChanged { path: PathBuf, name: String },
    Fatal(String),
}

impl From<String> for BackupAttemptError {
    fn from(value: String) -> Self { Self::Fatal(value) }
}
impl From<&str> for BackupAttemptError {
    fn from(value: &str) -> Self { Self::Fatal(value.to_owned()) }
}
impl std::fmt::Display for BackupAttemptError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::SourceChanged { name, .. } => write!(f, "File changed during backup: {name}. Retry after saving."),
            Self::Fatal(message) => f.write_str(message),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SourceStamp {
    len: u64,
    modified: std::time::SystemTime,
}

fn source_stamp(metadata: &fs::Metadata) -> std::io::Result<SourceStamp> {
    Ok(SourceStamp { len: metadata.len(), modified: metadata.modified()? })
}

// Require three unchanged one-second intervals, with at most twelve seconds
// of waiting. A disappeared/replaced file resets the observation window.
fn source_quiet(
    mut sample: impl FnMut() -> Option<SourceStamp>,
    mut pause: impl FnMut(),
    max_intervals: usize,
    stable_intervals: usize,
) -> bool {
    let mut previous = sample();
    let mut unchanged = 0;
    for _ in 0..max_intervals {
        pause();
        let current = sample();
        if current.is_some() && current == previous {
            unchanged += 1;
            if unchanged >= stable_intervals { return true; }
        } else {
            unchanged = 0;
        }
        previous = current;
    }
    false
}

fn wait_for_source_quiet(path: &Path) -> bool {
    source_quiet(
        || fs::symlink_metadata(path).ok()
            .filter(|m| m.is_file() && !m.file_type().is_symlink())
            .and_then(|m| source_stamp(&m).ok()),
        || std::thread::sleep(std::time::Duration::from_secs(1)),
        12,
        3,
    )
}

const MAX_BACKUP_ATTEMPTS: usize = 3;

// The caller holds its per-server backup lock for the whole operation.
// Every retry starts a fresh archive; no partial data is ever reused.
fn retry_source_changes<T>(
    server_id: i64,
    mut attempt: impl FnMut() -> Result<T, BackupAttemptError>,
    mut wait_until_quiet: impl FnMut(&Path) -> bool,
) -> Result<T, String> {
    for number in 1..=MAX_BACKUP_ATTEMPTS {
        match attempt() {
            Ok(value) => return Ok(value),
            Err(BackupAttemptError::SourceChanged { path, name }) => {
                if number == MAX_BACKUP_ATTEMPTS {
                    return Err(format!("File changed during backup: {name}. Source remained unstable after {number} attempts; retry after saving or back up while stopped."));
                }
                log::warn!("[Backup] server_id={server_id} attempt={number}/{MAX_BACKUP_ATTEMPTS} result=source_changed; waiting for stabilization before retry");
                if !wait_until_quiet(&path) {
                    return Err(format!("File changed during backup: {name}. Source did not stabilize within the bounded wait; retry after saving or back up while stopped."));
                }
            }
            Err(BackupAttemptError::Fatal(message)) => return Err(message),
        }
    }
    unreachable!("bounded backup attempt loop always returns")
}

impl BackupService {
    pub fn create_backup(server_path:&Path, backup_dir:&Path, id:i64, kind:BackupType, opts:&BackupOptions) -> Result<Backup,String> {
        Self::create_at(&Roots::local(server_path,false),backup_dir,id,kind,opts)
    }

    pub(crate) fn create_at(roots:&Roots, dir:&Path, id:i64, kind:BackupType, opts:&BackupOptions) -> Result<Backup,String> {
        retry_source_changes(
            id,
            || Self::create_attempt(roots, dir, id, kind.clone(), opts, |_| {}),
            wait_for_source_quiet,
        )
    }

    fn create_attempt(
        roots: &Roots,
        dir: &Path,
        id: i64,
        kind: BackupType,
        opts: &BackupOptions,
        mut after_stream: impl FnMut(&Path),
    ) -> Result<Backup, BackupAttemptError> {
        let requested = [opts.include_saves, opts.include_configs, opts.include_mods, opts.include_cluster];
        if !requested.contains(&true) { return Err("No backup categories selected".into()); }
        fs::create_dir_all(dir).map_err(err)?;
        let path = dir.join(format!("backup_{}_{}_{:016x}.zip",id,chrono::Utc::now().format("%Y%m%d_%H%M%S"),rand::random::<u64>()));
        let partial = path.with_extension("partial");
        let file = File::create_new(&partial).map_err(err)?;
        let result = (|| -> Result<Backup, BackupAttemptError> {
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
                    return Err(format!("Overlapping backup source or destination for {cat}").into());
                }
                let paths = inventory(root)?;
                if paths.is_empty() {return Err(format!("Empty required backup category: {cat}").into());}
                for entry in paths {
                    let rel=entry.strip_prefix(root).map_err(err)?.to_str().ok_or("Invalid file name")?.replace('\\',"/");
                    check_relative(&rel)?;
                    let name=format!("{cat}/{rel}");
                    zip.start_file(&name,opt).map_err(err)?;
                    let mut input=File::open(&entry).map_err(err)?;
                    let before = source_stamp(&input.metadata().map_err(err)?).map_err(err)?;
                    let fp = stream(&mut input, &mut zip)?;
                    // Test hook is a no-op in production. Recheck the handle
                    // AND live path: a writer may replace the file atomically.
                    after_stream(&entry);
                    let changed = || BackupAttemptError::SourceChanged {
                        path: entry.clone(),
                        name: name.clone(),
                    };
                    let after = source_stamp(&input.metadata().map_err(err)?).map_err(err)?;
                    let current = match fs::symlink_metadata(&entry) {
                        Ok(metadata) if metadata.is_file() && !metadata.file_type().is_symlink() =>
                            source_stamp(&metadata).map_err(err)?,
                        Ok(_) => return Err("Backup source became a link or unsupported file".into()),
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(changed()),
                        Err(e) => return Err(err(e).into()),
                    };
                    if before.len != fp.size || before != after || before != current {
                        return Err(changed());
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
        if let Err(ref failure) = result {
            if let Err(cleanup) = fs::remove_file(&partial) {
                if cleanup.kind() != std::io::ErrorKind::NotFound {
                    return Err(BackupAttemptError::Fatal(format!(
                        "{failure} Failed to remove incomplete backup: {cleanup}"
                    )));
                }
            }
        }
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

    use super::{retry_source_changes, source_quiet, BackupAttemptError, Roots, SourceStamp, MAX_BACKUP_ATTEMPTS};

    struct BackupFixture {
        root: std::path::PathBuf,
        roots: Roots,
        backups: std::path::PathBuf,
        world: std::path::PathBuf,
        options: BackupOptions,
    }

    impl BackupFixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("asm_live_backup_{}", rand::random::<u64>()));
            let saves = root.join("SavedArks").join("TheIsland_WP");
            std::fs::create_dir_all(&saves).unwrap();
            let world = saves.join("TheIsland_WP.ark");
            std::fs::write(&world, b"initial world").unwrap();
            let roots = Roots(super::CATEGORIES.map(|cat| root.join(cat)));
            let backups = root.join("backups");
            let options = BackupOptions {
                include_saves: true,
                include_configs: false,
                include_mods: false,
                include_cluster: false,
                compression_level: 0,
            };
            Self { root, roots, backups, world, options }
        }

        fn archive_count(&self) -> usize {
            std::fs::read_dir(&self.backups).unwrap().count()
        }

        fn assert_no_partial(&self) {
            assert!(std::fs::read_dir(&self.backups).unwrap().all(|entry| {
                entry.unwrap().path().extension().is_some_and(|ext| ext == "zip")
            }), "retry must discard every incomplete archive");
        }
    }

    impl Drop for BackupFixture {
        fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.root); }
    }

    #[test]
    fn live_backup_retries_changed_world_and_only_publishes_verified_archive() {
        let f = BackupFixture::new();
        let mut attempts = 0;
        let final_world = b"complete new world bytes after SaveWorld";
        let mut waits = 0;
        let backup = retry_source_changes(
            52,
            || {
                attempts += 1;
                BackupService::create_attempt(&f.roots, &f.backups, 52, BackupType::Auto, &f.options, |path| {
                    if attempts == 1 {
                        assert_eq!(path, f.world.as_path());
                        std::fs::write(path, final_world).unwrap();
                    }
                })
            },
            |path| {
                waits += 1;
                assert_eq!(path, f.world.as_path());
                assert_eq!(f.archive_count(), 0, "failed attempt must not publish or leave a partial");
                true
            },
        ).unwrap();
        assert_eq!((attempts, waits), (2, 1));
        assert_eq!(f.archive_count(), 1);
        f.assert_no_partial();
        assert!(backup.verified && BackupService::verify_backup(&backup.file_path).unwrap());
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&backup.file_path).unwrap()).unwrap();
        let mut bytes = Vec::new();
        std::io::Read::read_to_end(&mut zip.by_name("SavedArks/TheIsland_WP/TheIsland_WP.ark").unwrap(), &mut bytes).unwrap();
        assert_eq!(bytes, final_world);
        assert_eq!(std::fs::read(&f.world).unwrap(), final_world);
    }

    #[test]
    fn live_backup_continuous_changes_fail_closed_and_keep_prior_backup() {
        let f = BackupFixture::new();
        let prior = BackupService::create_at(&f.roots, &f.backups, 52, BackupType::Auto, &f.options).unwrap();
        let mut attempts = 0;
        let failure = retry_source_changes(
            52,
            || {
                attempts += 1;
                BackupService::create_attempt(&f.roots, &f.backups, 52, BackupType::Auto, &f.options, |path| {
                    let mut file = std::fs::OpenOptions::new().append(true).open(path).unwrap();
                    std::io::Write::write_all(&mut file, b"changed").unwrap();
                })
            },
            |_| {
                f.assert_no_partial();
                assert_eq!(f.archive_count(), 1);
                true
            },
        ).unwrap_err();
        assert!(failure.contains("Source remained unstable"), "{failure}");
        assert_eq!(attempts, MAX_BACKUP_ATTEMPTS);
        f.assert_no_partial();
        assert_eq!(f.archive_count(), 1);
        assert!(BackupService::verify_backup(&prior.file_path).unwrap());
    }

    #[test]
    fn backup_fatal_io_failure_is_not_retried_and_leaves_no_partial() {
        let f = BackupFixture::new();
        std::fs::remove_dir_all(&f.roots.0[0]).unwrap();
        let mut attempts = 0;
        let error = retry_source_changes(
            52,
            || {
                attempts += 1;
                BackupService::create_attempt(&f.roots, &f.backups, 52, BackupType::Auto, &f.options, |_| {})
            },
            |_| panic!("terminal failures must not wait or retry"),
        ).unwrap_err();
        assert!(error.contains("Missing or unreadable"));
        assert_eq!(attempts, 1);
        f.assert_no_partial();
        assert_eq!(f.archive_count(), 0);
    }

    #[test]
    fn backup_stabilization_timeout_does_not_start_second_archive() {
        let mut attempts = 0;
        let error = retry_source_changes(
            52,
            || {
                attempts += 1;
                Err::<(), _>(BackupAttemptError::SourceChanged {
                    path: "world.ark".into(), name: "SavedArks/world.ark".into(),
                })
            },
            |_| false,
        ).unwrap_err();
        assert!(error.contains("did not stabilize"));
        assert_eq!(attempts, 1);
    }

    #[test]
    fn backup_quiet_window_resets_after_change_or_disappearance() {
        let stamp = |len| Some(SourceStamp { len, modified: std::time::UNIX_EPOCH });
        let mut transient = [stamp(1), stamp(1), None, stamp(2), stamp(2), stamp(2), stamp(2)].into_iter();
        let mut intervals = 0;
        assert!(source_quiet(|| transient.next().flatten(), || intervals += 1, 8, 3));
        assert_eq!(intervals, 6);
        let mut len = 0;
        assert!(!source_quiet(|| {len += 1; stamp(len)}, || {}, 12, 3));
    }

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
