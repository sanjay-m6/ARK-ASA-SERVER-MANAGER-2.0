fn main() {
    let windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let release = std::env::var("PROFILE").as_deref() == Ok("release");

    let windows = if windows_msvc {
        // Match the Linux/macOS 8 MB main-thread stack for our Tauri application.
        println!("cargo:rustc-link-arg-bin=asa-server-manager=/STACK:8388608");

        // Tauri's resource embedding applies to the app binary, not Rust's
        // library unit-test executable (tauri-apps/tauri#13419). Without a
        // Common Controls v6 activation context, Windows selects comctl32 v5
        // and the static TaskDialogIndirect import prevents tests from starting.
        // Have MSVC embed the dependency in every linked target instead.
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");

        // Preserve the existing release application's elevation, compatibility,
        // DPI and long-path settings, but never require admin for library tests.
        if release {
            let manifest = std::path::Path::new(&std::env::var_os("CARGO_MANIFEST_DIR")
                .expect("CARGO_MANIFEST_DIR"))
                .join("app.manifest");
            println!("cargo:rerun-if-changed={}", manifest.display());
            println!("cargo:rustc-link-arg-bin=asa-server-manager=/MANIFESTUAC:NO");
            println!("cargo:rustc-link-arg-bin=asa-server-manager=/MANIFESTINPUT:{}", manifest.display());
        }

        // Do not embed a second RT_MANIFEST via the Windows resource compiler.
        tauri_build::WindowsAttributes::new_without_app_manifest()
    } else {
        // Keep Tauri's original behavior for non-MSVC targets.
        let mut attributes = tauri_build::WindowsAttributes::new();
        if release {
            attributes = attributes.app_manifest(include_str!("app.manifest"));
        }
        attributes
    };

    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(windows)
            .plugin(
                "server-org",
                tauri_build::InlinedPlugin::new().commands(&[
                    "create_folder",
                    "get_all_folders",
                    "get_folder_hierarchy",
                    "update_folder",
                    "delete_folder",
                    "add_server_to_folder",
                    "remove_server_from_folder",
                    "get_server_folders",
                    "archive_server",
                    "restore_server",
                    "is_server_archived",
                    "get_archived_servers",
                    "update_server_customization",
                    "get_server_customization",
                    "create_dashboard_layout",
                    "get_user_layouts",
                    "delete_layout",
                    "create_server_group",
                    "get_all_server_groups",
                    "log_server_activity",
                    "get_server_activity_stats",
                    "get_dashboard_statistics",
                    "bulk_move_servers",
                    "bulk_archive_servers",
                    "bulk_tag_servers",
                    "bulk_color_servers",
                    "search_servers",
                    "get_servers_by_status",
                    "get_servers_by_map",
                    "get_servers_by_group",
                    "get_servers_by_tag",
                    "get_active_servers",
                    "get_inactive_servers",
                    "get_organization_snapshot",
                    "export_server_organization",
                    "import_server_organization",
                    "reorder_servers",
                    "assign_server_priority",
                    "auto_archive_inactive_servers",
                    "get_server_comparison_stats",
                ]),
            ),
    )
    .expect("failed to run build script");
}
