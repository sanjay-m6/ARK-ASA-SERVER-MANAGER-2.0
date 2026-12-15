use tauri::State;
use serde::Serialize;
use crate::AppState;
use crate::models::HardwareAllocation;

#[derive(Serialize)]
pub struct CpuTopology {
    pub logical_cores: usize,
    pub physical_cores: usize,
}

pub fn normalize_server_type(server_type: Option<&str>) -> String {
    match server_type.map(|s| s.trim().to_ascii_uppercase()).as_deref() {
        Some("ASE") => "ASE".to_string(),
        _ => "ASA".to_string(),
    }
}

pub fn normalize_priority_label(raw: &str) -> &'static str {
    let key: String = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != '-')
        .flat_map(|c| c.to_lowercase())
        .collect();
    match key.as_str() {
        "realtime" | "high" => "High", // Downgrade RealTime safely to High
        "abovenormal" => "AboveNormal",
        "belownormal" => "BelowNormal",
        "idle" | "low" => "Idle",
        _ => "Normal",
    }
}

pub fn parse_affinity_mask(use_all_cores: bool, cpu_affinity_json: &str) -> Option<usize> {
    if use_all_cores {
        return None;
    }
    let cores = serde_json::from_str::<Vec<usize>>(cpu_affinity_json).ok()?;
    if cores.is_empty() {
        return None;
    }
    let max_bits = std::mem::size_of::<usize>() * 8;
    let mut mask: usize = 0;
    for core in cores {
        if core < max_bits {
            mask |= 1usize << core;
        }
    }
    if mask > 0 { Some(mask) } else { None }
}

/// Apply CPU affinity & process priority onto a running OS process by PID.
pub fn apply_process_hardware_limits_to_pid(
    pid: u32,
    use_all_cores: bool,
    cpu_affinity_json: &str,
    process_priority: &str,
    server_id: i64,
) {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            OpenProcess, SetPriorityClass, SetProcessAffinityMask, ABOVE_NORMAL_PRIORITY_CLASS,
            BELOW_NORMAL_PRIORITY_CLASS, HIGH_PRIORITY_CLASS, IDLE_PRIORITY_CLASS,
            NORMAL_PRIORITY_CLASS, PROCESS_SET_INFORMATION,
        };

        let normalized = normalize_priority_label(process_priority);
        if process_priority
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .eq_ignore_ascii_case("RealTime")
        {
            println!(
                "  ⚠️ [SAFETY-FIX] Downgrading RealTime process priority to High for Server {}",
                server_id
            );
        }

        let priority_flag = match normalized {
            "High" => HIGH_PRIORITY_CLASS,
            "AboveNormal" => ABOVE_NORMAL_PRIORITY_CLASS,
            "BelowNormal" => BELOW_NORMAL_PRIORITY_CLASS,
            "Idle" => IDLE_PRIORITY_CLASS,
            _ => NORMAL_PRIORITY_CLASS,
        };

        unsafe {
            let handle = OpenProcess(PROCESS_SET_INFORMATION, 0, pid);
            if !handle.is_null() {
                SetPriorityClass(handle, priority_flag);
                if let Some(mask) = parse_affinity_mask(use_all_cores, cpu_affinity_json) {
                    SetProcessAffinityMask(handle, mask);
                    println!(
                        "  ✅ Applied CPU Affinity Mask: {} for Server {} (PID {})",
                        mask, server_id, pid
                    );
                }
                println!(
                    "  ✅ Applied Process Priority: {} for Server {} (PID {})",
                    normalized, server_id, pid
                );
                CloseHandle(handle);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (pid, use_all_cores, cpu_affinity_json, process_priority, server_id);
    }
}

#[tauri::command]
pub fn get_cpu_topology(state: State<'_, AppState>) -> Result<CpuTopology, String> {
    let mut sys = state.sys.lock().map_err(|_| "Sysinfo lock failed".to_string())?;
    sys.refresh_cpu_all();

    let logical_cores = sys.cpus().len();
    let physical_cores = sys.physical_core_count().unwrap_or(logical_cores);

    Ok(CpuTopology {
        logical_cores,
        physical_cores,
    })
}

#[tauri::command]
pub fn get_hardware_allocation(
    state: State<'_, AppState>,
    server_id: i64,
    server_type: Option<String>,
) -> Result<HardwareAllocation, String> {
    let resolved_type = normalize_server_type(server_type.as_deref());
    let db = state.db.lock().map_err(|_| "Database lock failed".to_string())?;
    let conn = db.get_connection().map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare(
            "SELECT use_all_cores, cpu_affinity, process_priority \
             FROM hardware_allocation WHERE server_id = ?1 AND server_type = ?2",
        )
        .map_err(|e| e.to_string())?;

    let result = stmt.query_row(rusqlite::params![server_id, resolved_type], |row| {
        let use_all_cores_int: i32 = row.get(0)?;
        let cpu_affinity: Option<String> = row.get(1)?;
        let process_priority: Option<String> = row.get(2)?;

        Ok(HardwareAllocation {
            server_id,
            server_type: resolved_type.clone(),
            use_all_cores: use_all_cores_int != 0,
            cpu_affinity: cpu_affinity.unwrap_or_else(|| "[]".to_string()),
            process_priority: process_priority.unwrap_or_else(|| "Normal".to_string()),
        })
    });

    match result {
        Ok(alloc) => Ok(alloc),
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(HardwareAllocation {
            server_id,
            server_type: resolved_type,
            use_all_cores: true,
            cpu_affinity: "[]".to_string(),
            process_priority: "Normal".to_string(),
        }),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn save_hardware_allocation(
    state: State<'_, AppState>,
    allocation: HardwareAllocation,
) -> Result<(), String> {
    let resolved_type = normalize_server_type(Some(&allocation.server_type));
    let running_pid: Option<u32> = {
        let db = state.db.lock().map_err(|_| "Database lock failed".to_string())?;
        let conn = db.get_connection().map_err(|e| e.to_string())?;

        conn.execute(
            "INSERT INTO hardware_allocation (server_id, server_type, use_all_cores, cpu_affinity, process_priority)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(server_id, server_type) DO UPDATE SET
             use_all_cores = ?3, cpu_affinity = ?4, process_priority = ?5",
            rusqlite::params![
                allocation.server_id,
                resolved_type,
                if allocation.use_all_cores { 1 } else { 0 },
                allocation.cpu_affinity,
                allocation.process_priority,
            ],
        )
        .map_err(|e| e.to_string())?;

        let table = if resolved_type == "ASE" { "ase_servers" } else { "servers" };
        conn.query_row(
            &format!("SELECT process_id FROM {} WHERE id = ?1", table),
            [allocation.server_id],
            |row| row.get::<_, Option<u32>>(0),
        )
        .ok()
        .flatten()
    };

    if let Some(pid) = running_pid {
        apply_process_hardware_limits_to_pid(
            pid,
            allocation.use_all_cores,
            &allocation.cpu_affinity,
            &allocation.process_priority,
            allocation.server_id,
        );
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_priority_and_affinity_masks() {
        assert_eq!(normalize_priority_label("Above Normal"), "AboveNormal");
        assert_eq!(normalize_priority_label("Below Normal"), "BelowNormal");
        assert_eq!(normalize_priority_label("RealTime"), "High");
        assert_eq!(normalize_priority_label("Idle"), "Idle");
        assert_eq!(normalize_priority_label("Normal"), "Normal");

        assert_eq!(parse_affinity_mask(true, "[0, 2]"), None);
        assert_eq!(parse_affinity_mask(false, "[]"), None);
        assert_eq!(parse_affinity_mask(false, "[0, 2, 3]"), Some(0b1101));
    }

    #[test]
    fn server_type_is_normalized() {
        assert_eq!(normalize_server_type(None), "ASA");
        assert_eq!(normalize_server_type(Some("ase")), "ASE");
        assert_eq!(normalize_server_type(Some("ASA")), "ASA");
    }
}
