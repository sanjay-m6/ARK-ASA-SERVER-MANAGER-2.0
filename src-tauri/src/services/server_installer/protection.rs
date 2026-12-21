use super::InstallMode;
use std::fs;
use std::path::{Path, PathBuf};

pub(super) fn check_disk_space(target: f64, staging: f64) -> Result<(), String> {
    for (role, gb) in [("server", target), ("SteamCMD staging", staging)] {
        if !gb.is_finite() || gb <= 0.0 {
            return Err(format!("No available space reported on {role} storage. Check the mount and free space, then retry."));
        }
    }
    Ok(())
}

pub(super) fn verify_server_files(root: &Path, app_id: &str) -> Result<(), String> {
    let exe = match (app_id, cfg!(windows)) {
        ("376030", false) => "Linux/ShooterGameServer",
        ("376030", true) => "Win64/ShooterGameServer.exe",
        _ => "Win64/ArkAscendedServer.exe",
    };
    let path = root.join("ShooterGame/Binaries").join(exe);
    if !path.metadata().is_ok_and(|m| m.is_file() && m.len() > 0) {
        return Err(format!("SteamCMD finished but {} is missing or empty. Run Repair.", path.display()));
    }
    let content = root.join("ShooterGame/Content");
    // SteamCMD validate handles integrity. Also reject an incomplete depot or
    // an empty content marker even if the process exited with code zero.
    let mut found = false;
    for item in walkdir::WalkDir::new(&content).into_iter().filter_entry(|entry| {
        !entry.file_name().eq_ignore_ascii_case("Mods")
    }) {
        let entry = item.map_err(|e| format!("Could not verify installed content: {e}"))?;
        if !entry.file_type().is_file() { continue; }
        let Some(ext) = entry.path().extension().and_then(|e| e.to_str()) else { continue; };
        if matches!(ext.to_ascii_lowercase().as_str(), "pak" | "umap" | "ucas" | "utoc") {
            if !entry.metadata().is_ok_and(|m| m.len() > 0) {
                return Err(format!("Installed data is empty: {}. Run Repair.", entry.path().display()));
            }
            found = true;
        }
    }
    if !found { return Err("SteamCMD did not install any server map or package data. Run Repair.".into()); }
    Ok(())
}

/// No retry deletes or rewrites a manifest. Force reinstall explicitly sets
/// aside only the selected app's ACF and keeps existing chunks for validation.
pub(super) struct ManifestGuard {
    active: PathBuf,
    original: Option<PathBuf>,
}
impl ManifestGuard {
    pub fn prepare(root: &Path, app_id: &str, mode: InstallMode) -> Result<Self, String> {
        let active = root.join("steamapps").join(format!("appmanifest_{app_id}.acf"));
        let mut original = None;
        if mode == InstallMode::ForceReinstall && active.try_exists().map_err(|e| e.to_string())? {
            let backup = active.with_extension(format!("acf.reinstall-{:x}", rand::random::<u64>()));
            fs::rename(&active, &backup).map_err(|e| format!("Cannot preserve the existing app manifest: {e}"))?;
            original = Some(backup);
        }
        Ok(Self { active, original })
    }
    pub fn finish(&mut self, success: bool) -> Result<(), String> {
        if let Some(old) = self.original.take() {
            if success {
                fs::remove_file(&old).map_err(|e| format!("Could not clean up manifest backup {}: {e}", old.display()))?;
            } else {
                if self.active.try_exists().map_err(|e| e.to_string())? {
                    fs::rename(&self.active, old.with_extension("partial")).map_err(|e| format!("Could not retain interrupted manifest: {e}"))?;
                }
                fs::rename(&old, &self.active).map_err(|e| format!("Restore manifest from {}: {e}", old.display()))?;
            }
        }
        Ok(())
    }
}

const PROXIES: &[&str] = &["version.dll", "winhttp.dll", "dxgi.dll", "psapi.dll"];

pub(super) struct ProtectedPlugins {
    source: PathBuf,
    backup: PathBuf,
}

fn copy_tree(src: &Path, dst: &Path) -> std::io::Result<()> {
    let meta = src.symlink_metadata()?;
    if meta.file_type().is_symlink() {
        return Err(std::io::Error::other("Linked plugin path requires manual backup"));
    }
    if meta.is_dir() {
        fs::create_dir_all(dst)?;
        for item in fs::read_dir(src)? {
            let item = item?;
            copy_tree(&item.path(), &dst.join(item.file_name()))?;
        }
    } else {
        fs::copy(src, dst)?;
    }
    Ok(())
}

impl ProtectedPlugins {
    pub fn capture(root: &Path) -> Result<Self, String> {
        let source = root.join("ShooterGame/Binaries/Win64");
        let backup = root.join(format!(".asm-plugins-{:032x}", rand::random::<u128>()));
        for name in PROXIES.iter().copied().chain(["AsaApi", "ArkApi"]) {
            let file = source.join(name);
            if !file.try_exists().map_err(|e| e.to_string())? { continue; }
            fs::create_dir_all(&backup).and_then(|_| copy_tree(&file, &backup.join(name)))
                .map_err(|e| format!("Plugin backup failed before patching {name}: {e}"))?;
        }
        Ok(Self { source, backup })
    }

    pub fn restore(&mut self, success: bool) -> Result<(), String> {
        if !self.backup.try_exists().map_err(|e| e.to_string())? { return Ok(()); }
        self.restore_files(success).map_err(|e| format!("Could not restore all plugins. Retained backup at {}: {e}", self.backup.display()))
    }

    fn restore_files(&self, success: bool) -> std::io::Result<()> {
        fs::create_dir_all(&self.source)?;
        for entry in fs::read_dir(&self.backup)? {
            let item = entry?;
            let name = item.file_name();
            let active = self.source.join(&name);
            if success && PROXIES.iter().any(|dll| name.eq_ignore_ascii_case(*dll)) {
                // Preserve the existing post-update quarantine without overwriting
                // a disabled copy the operator already saved.
                let mut disabled = active.with_extension("dll.disabled");
                if disabled.try_exists()? {
                    disabled = active.with_extension(format!("dll.{:x}.disabled", rand::random::<u64>()));
                }
                fs::copy(item.path(), disabled)?;
                if active.try_exists()? { fs::remove_file(active)?; }
            } else {
                copy_tree(&item.path(), &active)?;
            }
        }
        fs::remove_dir_all(&self.backup)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matching_manifest_does_not_bypass_validation_or_file_checks() {
        assert!(!InstallMode::Fresh.validate(false));
        assert!(InstallMode::Fresh.validate(true));
        assert!(InstallMode::Repair.validate(false));
        assert!(InstallMode::ForceReinstall.validate(false));
        let root = std::env::temp_dir().join(format!("asm-validate-{}", rand::random::<u64>()));
        fs::create_dir_all(root.join("steamapps")).unwrap();
        let data = root.join("ShooterGame/Content/Paks/main.pak");
        fs::create_dir_all(data.parent().unwrap()).unwrap();
        for (id, exe) in [("2430930", "Win64/ArkAscendedServer.exe"),
            ("376030", if cfg!(windows) { "Win64/ShooterGameServer.exe" } else { "Linux/ShooterGameServer" })] {
            fs::write(root.join(format!("steamapps/appmanifest_{id}.acf")), "\"buildid\" \"500\"").unwrap();
            assert_eq!(super::super::get_local_build_id(&root, id).unwrap(), "500");
            assert!(verify_server_files(&root, id).is_err());
            let file = root.join("ShooterGame/Binaries").join(exe);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, "test").unwrap();
            fs::write(&data, []).unwrap();
            assert!(verify_server_files(&root, id).is_err());
            fs::write(&data, "test").unwrap();
            verify_server_files(&root, id).unwrap();
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn interrupted_reinstall_keeps_resume_files_and_user_content() {
        let root = std::env::temp_dir().join(format!("asm-protect-{}", rand::random::<u64>()));
        let files = ["steamapps/appmanifest_376030.acf", "steamapps/appmanifest_999.acf",
            "steamapps/downloading/376030/test", "ShooterGame/Saved/SavedArks/world.ark",
            "ShooterGame/Saved/Config/test.ini", "ShooterGame/Content/Mods/2.mod",
            "ShooterGame/Binaries/Win64/version.dll", "ShooterGame/Binaries/Win64/ArkApi/test"];
        for name in files {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, name).unwrap();
        }
        let mut plugins = ProtectedPlugins::capture(&root).unwrap();
        let mut guard = ManifestGuard::prepare(&root, "376030", InstallMode::ForceReinstall).unwrap();
        fs::write(root.join(files[0]), "partial").unwrap();
        fs::write(root.join(files[6]), "changed").unwrap();
        guard.finish(false).unwrap();
        plugins.restore(false).unwrap();
        for name in files { assert_eq!(fs::read_to_string(root.join(name)).unwrap(), name); }
        assert!(check_disk_space(0.0, 1.0).is_err());
        assert!(check_disk_space(1.0, 0.0).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
