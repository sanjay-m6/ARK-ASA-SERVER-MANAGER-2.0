pub mod windows;
pub mod linux;
#[cfg(test)]
pub mod tests;

use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OperatingSystem {
    Windows,
    Linux,
    MacOS,
    Unknown,
}

impl OperatingSystem {
    pub fn current() -> Self {
        if cfg!(target_os = "windows") {
            OperatingSystem::Windows
        } else if cfg!(target_os = "linux") {
            OperatingSystem::Linux
        } else if cfg!(target_os = "macos") {
            OperatingSystem::MacOS
        } else {
            OperatingSystem::Unknown
        }
    }

    pub fn is_windows(&self) -> bool {
        matches!(self, OperatingSystem::Windows)
    }

    pub fn is_linux(&self) -> bool {
        matches!(self, OperatingSystem::Linux)
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            OperatingSystem::Windows => "windows",
            OperatingSystem::Linux => "linux",
            OperatingSystem::MacOS => "macos",
            OperatingSystem::Unknown => "unknown",
        }
    }
}

/// Cross-platform helper functions for path formatting, executables, and process creation
pub struct Platform;

impl Platform {
    /// Get the current operating system
    pub fn os() -> OperatingSystem {
        OperatingSystem::current()
    }

    /// Expands leading `~` or `~/` to the user's home directory
    pub fn expand_tilde<P: AsRef<Path>>(path: P) -> PathBuf {
        let path = path.as_ref();
        let path_str = path.to_string_lossy();
        if path_str == "~" {
            if let Some(home) = self::home_dir() {
                return home;
            }
        } else if path_str.starts_with("~/") || path_str.starts_with("~\\") {
            if let Some(home) = self::home_dir() {
                return home.join(&path_str[2..]);
            }
        }
        path.to_path_buf()
    }

    /// Resolve an executable name with the proper OS extension (.exe on Windows)
    pub fn executable_name(base: &str) -> String {
        if cfg!(target_os = "windows") {
            if base.to_lowercase().ends_with(".exe") || base.to_lowercase().ends_with(".bat") || base.to_lowercase().ends_with(".cmd") {
                base.to_string()
            } else {
                format!("{}.exe", base)
            }
        } else {
            // Linux / Unix
            base.trim_end_matches(".exe").trim_end_matches(".EXE").to_string()
        }
    }

    /// Returns the SteamCMD executable name for the current OS
    pub fn steamcmd_executable_name() -> &'static str {
        if cfg!(target_os = "windows") {
            "steamcmd.exe"
        } else {
            "steamcmd.sh"
        }
    }

    /// Returns the default root backup directory for the current OS
    pub fn default_backup_dir() -> PathBuf {
        if cfg!(target_os = "windows") {
            PathBuf::from("C:/ASA_Backups")
        } else {
            if let Some(home) = self::home_dir() {
                home.join("ASA_Backups")
            } else {
                PathBuf::from("/var/backups/asa_server_manager")
            }
        }
    }

    /// Returns the default root server directory for the current OS
    pub fn default_server_dir() -> PathBuf {
        if cfg!(target_os = "windows") {
            PathBuf::from("C:/ARKServers")
        } else {
            if let Some(home) = self::home_dir() {
                home.join("ASA-SERVERS")
            } else {
                PathBuf::from("/var/servers/asa")
            }
        }
    }

    /// Returns the default root cluster directory for the current OS
    pub fn default_cluster_dir() -> PathBuf {
        if cfg!(target_os = "windows") {
            PathBuf::from("C:/ASA_Clusters")
        } else {
            if let Some(home) = self::home_dir() {
                home.join("ASA_Clusters")
            } else {
                PathBuf::from("/var/clusters/asa_server_manager")
            }
        }
    }

    /// Returns a fallback cluster directory in the user's home folder if root C: is not writable
    pub fn fallback_cluster_dir() -> PathBuf {
        if let Some(home) = self::home_dir() {
            home.join("ASA_Clusters")
        } else {
            Self::default_cluster_dir()
        }
    }

    /// Returns the default root ASE cluster directory for the current OS
    pub fn default_ase_cluster_dir() -> PathBuf {
        if cfg!(target_os = "windows") {
            PathBuf::from("C:/ASE_Clusters")
        } else {
            if let Some(home) = self::home_dir() {
                home.join("ASE_Clusters")
            } else {
                PathBuf::from("/var/clusters/ase_server_manager")
            }
        }
    }

    /// Returns a fallback ASE cluster directory in the user's home folder
    pub fn fallback_ase_cluster_dir() -> PathBuf {
        if let Some(home) = self::home_dir() {
            home.join("ASE_Clusters")
        } else {
            Self::default_ase_cluster_dir()
        }
    }

    /// Return Windows CREATE_NO_WINDOW creation flag (0x08000000 on Windows, 0 on non-Windows)
    pub fn creation_flags() -> u32 {
        if cfg!(target_os = "windows") {
            0x08000000
        } else {
            0
        }
    }

    /// Ensure proper executable permissions on Linux (chmod +x)
    pub fn ensure_executable_permissions(path: &Path) -> Result<(), String> {
        if !path.exists() {
            return Err(format!("File does not exist: {:?}", path));
        }

        #[cfg(target_family = "unix")]
        {
            use std::os::unix::fs::PermissionsExt;
            match std::fs::metadata(path) {
                Ok(metadata) => {
                    let mut perms = metadata.permissions();
                    let current_mode = perms.mode();
                    // Add executable bits (0o755)
                    perms.set_mode(current_mode | 0o111);
                    if let Err(e) = std::fs::set_permissions(path, perms) {
                        return Err(format!("Failed to set executable permissions on {:?}: {}", path, e));
                    }
                }
                Err(e) => return Err(format!("Failed to read metadata for {:?}: {}", path, e)),
            }
        }

        Ok(())
    }

    /// Resolve ShooterGame/Saved/Config/<subdir> safely for both ASA and ASE on Windows/Linux.
    /// ASA runs as a Win64 executable (directly on Windows or under Wine/Proton on Linux),
    /// so it uses "WindowsServer", while native Linux ASE uses "LinuxServer".
    pub fn server_config_subdir(install_path: &Path, server_type: &str) -> &'static str {
        if server_type.eq_ignore_ascii_case("ASA") {
            return "WindowsServer";
        }

        let is_win_binary = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Win64")
            .join("ShooterGameServer.exe")
            .exists();
        let win_config_exists = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join("WindowsServer")
            .exists();
        if is_win_binary || win_config_exists {
            return "WindowsServer";
        }

        let is_linux_binary = install_path
            .join("ShooterGame")
            .join("Binaries")
            .join("Linux")
            .exists();
        let linux_config_exists = install_path
            .join("ShooterGame")
            .join("Saved")
            .join("Config")
            .join("LinuxServer")
            .exists();
        if is_linux_binary || linux_config_exists {
            return "LinuxServer";
        }

        if cfg!(target_os = "linux") {
            "LinuxServer"
        } else {
            "WindowsServer"
        }
    }
}

pub fn home_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(PathBuf::from)
}

pub trait CommandNoWindowExt {
    fn no_window(&mut self) -> &mut Self;
}

impl CommandNoWindowExt for std::process::Command {
    fn no_window(&mut self) -> &mut Self {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            self.creation_flags(0x08000000);
        }
        self
    }
}

impl CommandNoWindowExt for tokio::process::Command {
    fn no_window(&mut self) -> &mut Self {
        #[cfg(target_os = "windows")]
        {
            self.creation_flags(0x08000000);
        }
        self
    }
}

#[cfg(test)]
mod platform_unit_tests {
    use super::Platform;

    #[test]
    fn server_config_subdir_detects_asa_and_ase_platforms() {
        let root = std::env::temp_dir().join(format!("ark_platform_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);

        let asa_dir = root.join("asa");
        std::fs::create_dir_all(&asa_dir).unwrap();
        assert_eq!(Platform::server_config_subdir(&asa_dir, "ASA"), "WindowsServer");

        let ase_win = root.join("ase_win");
        std::fs::create_dir_all(ase_win.join("ShooterGame/Binaries/Win64")).unwrap();
        std::fs::write(
            ase_win.join("ShooterGame/Binaries/Win64/ShooterGameServer.exe"),
            b"MZ",
        )
        .unwrap();
        assert_eq!(Platform::server_config_subdir(&ase_win, "ASE"), "WindowsServer");

        let ase_linux = root.join("ase_linux");
        std::fs::create_dir_all(ase_linux.join("ShooterGame/Saved/Config/LinuxServer")).unwrap();
        assert_eq!(
            Platform::server_config_subdir(&ase_linux, "ASE"),
            "LinuxServer"
        );

        let _ = std::fs::remove_dir_all(&root);
    }
}
