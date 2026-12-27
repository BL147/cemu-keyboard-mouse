use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader};
use std::net::UdpSocket;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{RunEvent, State};

#[derive(Clone, Serialize, Deserialize, Default)]
struct TelemetryPayload {
    lx: f64,
    ly: f64,
    rx: f64,
    ry: f64,
    btns: Vec<String>,
    locked: bool,
}

struct BridgeRuntime {
    child: Option<Child>,
    pid: Option<u32>,
    cemu_connected: bool,
    mouse_locked: bool,
    telemetry: TelemetryPayload,
    logs: Vec<String>,
}

impl Default for BridgeRuntime {
    fn default() -> Self {
        Self {
            child: None,
            pid: None,
            cemu_connected: false,
            mouse_locked: false,
            telemetry: TelemetryPayload::default(),
            logs: Vec::new(),
        }
    }
}

struct AppState {
    runtime: Arc<Mutex<BridgeRuntime>>,
}

#[derive(Serialize)]
struct StatusPayload {
    running: bool,
    pid: Option<u32>,
    cemu_connected: bool,
    mouse_locked: bool,
    telemetry: TelemetryPayload,
    logs: Vec<String>,
}

#[derive(Serialize)]
struct CemuDetectionPayload {
    app_found: bool,
    app_path: Option<String>,
    profiles_dir: String,
    profiles_dir_exists: bool,
    botw_profile_exists: bool,
    controller0_exists: bool,
}

#[derive(Serialize)]
struct DiagnosticsPayload {
    os: String,
    arch: String,
    python_version: String,
    pynput_ok: bool,
    quartz_ok: bool,
    udp_port_free: bool,
    project_dir: String,
}

fn find_project_dir() -> Result<PathBuf, String> {
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let candidates = [
        cwd.clone(),
        cwd.join(".."),
        cwd.join("../.."),
        PathBuf::from("/Users/bl147/.gemini/antigravity/scratch/cemu-kbm-dsu"),
    ];

    for dir in candidates {
        if dir.join("cemu_kbm_dsu.py").exists() && dir.join("config.json").exists() {
            return dir.canonicalize().map_err(|e| e.to_string());
        }
    }

    Err("Could not locate cemu_kbm_dsu.py and config.json".to_string())
}

fn cemu_profiles_path() -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").map_err(|e| e.to_string())?;
        return Ok(PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("Cemu")
            .join("controllerProfiles"));
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").map_err(|e| e.to_string())?;
        return Ok(PathBuf::from(appdata).join("Cemu").join("controllerProfiles"));
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let home = std::env::var("HOME").map_err(|e| e.to_string())?;
        return Ok(PathBuf::from(home)
            .join(".config")
            .join("Cemu")
            .join("controllerProfiles"));
    }
}

fn push_log(runtime: &Arc<Mutex<BridgeRuntime>>, line: String) {
    if let Ok(mut rt) = runtime.lock() {
        if let Some(json_str) = line.strip_prefix("[TELEM] ") {
            if let Ok(telem) = serde_json::from_str::<TelemetryPayload>(json_str) {
                rt.mouse_locked = telem.locked;
                rt.telemetry = telem;
            }
            return;
        }
        if line.contains("[DSU] Cemu connected") {
            rt.cemu_connected = true;
        }
        if line.contains("LOCKED (camera active)") {
            rt.mouse_locked = true;
        } else if line.contains("UNLOCKED (cursor free)") {
            rt.mouse_locked = false;
        }
        rt.logs.push(line);
        if rt.logs.len() > 200 {
            let drain_count = rt.logs.len() - 200;
            rt.logs.drain(0..drain_count);
        }
    }
}

fn stop_child_gracefully(child: &mut Child) {
    #[cfg(unix)]
    {
        let pid = child.id().to_string();
        let _ = Command::new("kill").args(["-TERM", &pid]).status();
        for _ in 0..10 {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn build_status(runtime: &Arc<Mutex<BridgeRuntime>>) -> StatusPayload {
    let mut rt = runtime.lock().expect("runtime lock poisoned");
    let running = match rt.child.as_mut() {
        Some(child) => match child.try_wait() {
            Ok(None) => true,
            _ => {
                rt.child = None;
                rt.pid = None;
                rt.cemu_connected = false;
                rt.mouse_locked = false;
                rt.telemetry = TelemetryPayload::default();
                false
            }
        },
        None => false,
    };

    StatusPayload {
        running,
        pid: rt.pid,
        cemu_connected: rt.cemu_connected,
        mouse_locked: rt.mouse_locked,
        telemetry: rt.telemetry.clone(),
        logs: rt.logs.clone(),
    }
}

#[tauri::command]
fn get_config() -> Result<Value, String> {
    let dir = find_project_dir()?;
    let raw = fs::read_to_string(dir.join("config.json")).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_config(config: Value) -> Result<(), String> {
    let dir = find_project_dir()?;
    let pretty = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(dir.join("config.json"), format!("{pretty}\n")).map_err(|e| e.to_string())
}

#[tauri::command]
fn export_config() -> Result<String, String> {
    let dir = find_project_dir()?;
    fs::read_to_string(dir.join("config.json")).map_err(|e| e.to_string())
}

#[tauri::command]
fn import_config(json_str: String) -> Result<Value, String> {
    let parsed: Value = serde_json::from_str(&json_str).map_err(|e| format!("Invalid JSON: {e}"))?;
    if parsed.get("buttons").is_none() || parsed.get("mouse").is_none() {
        return Err("Missing required 'buttons' or 'mouse' sections.".to_string());
    }
    let dir = find_project_dir()?;
    let pretty = serde_json::to_string_pretty(&parsed).map_err(|e| e.to_string())?;
    fs::write(dir.join("config.json"), format!("{pretty}\n")).map_err(|e| e.to_string())?;
    Ok(parsed)
}

#[tauri::command]
fn set_binding_mode(active: bool) -> Result<(), String> {
    let dir = find_project_dir()?;
    let flag = dir.join(".binding_mode");
    if active {
        fs::write(&flag, "1").map_err(|e| e.to_string())?;
    } else if flag.exists() {
        let _ = fs::remove_file(&flag);
    }
    Ok(())
}

#[tauri::command]
fn start_bridge(state: State<AppState>) -> Result<StatusPayload, String> {
    {
        let mut rt = state.runtime.lock().map_err(|e| e.to_string())?;
        if let Some(child) = rt.child.as_mut() {
            if let Ok(None) = child.try_wait() {
                return Err("Bridge is already running.".to_string());
            }
        }
        rt.logs.clear();
        rt.cemu_connected = false;
        rt.mouse_locked = false;
        rt.telemetry = TelemetryPayload::default();
    }

    let dir = find_project_dir()?;
    let python_bin = if cfg!(target_os = "windows") {
        "python"
    } else {
        "python3"
    };

    let mut child = Command::new(python_bin)
        .arg("-u")
        .arg(dir.join("cemu_kbm_dsu.py"))
        .arg("--telemetry")
        .current_dir(&dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to launch {python_bin}: {e}"))?;

    let pid = child.id();

    if let Some(stdout) = child.stdout.take() {
        let rt_clone = Arc::clone(&state.runtime);
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                let clean = line.trim().to_string();
                if !clean.is_empty() {
                    push_log(&rt_clone, clean);
                }
            }
        });
    }

    if let Some(stderr) = child.stderr.take() {
        let rt_clone = Arc::clone(&state.runtime);
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                let clean = line.trim().to_string();
                if !clean.is_empty() {
                    push_log(&rt_clone, format!("[stderr] {clean}"));
                }
            }
        });
    }

    {
        let mut rt = state.runtime.lock().map_err(|e| e.to_string())?;
        rt.child = Some(child);
        rt.pid = Some(pid);
    }

    Ok(build_status(&state.runtime))
}

#[tauri::command]
fn stop_bridge(state: State<AppState>) -> Result<StatusPayload, String> {
    {
        let mut rt = state.runtime.lock().map_err(|e| e.to_string())?;
        if let Some(mut child) = rt.child.take() {
            stop_child_gracefully(&mut child);
        }
        rt.pid = None;
        rt.cemu_connected = false;
        rt.mouse_locked = false;
        rt.telemetry = TelemetryPayload::default();
        rt.logs.push("[Bridge] Stopped by user.".to_string());
    }
    Ok(build_status(&state.runtime))
}

#[tauri::command]
fn get_status(state: State<AppState>) -> StatusPayload {
    build_status(&state.runtime)
}

#[tauri::command]
fn get_cemu_profiles_dir() -> Result<String, String> {
    let path = cemu_profiles_path()?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn detect_cemu_install() -> Result<CemuDetectionPayload, String> {
    let profiles_dir = cemu_profiles_path()?;
    let mut app_path: Option<String> = None;

    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_default();
        let candidates = [
            PathBuf::from("/Applications/Cemu.app"),
            PathBuf::from(&home).join("Applications/Cemu.app"),
        ];
        for c in candidates {
            if c.exists() {
                app_path = Some(c.to_string_lossy().to_string());
                break;
            }
        }
    }

    Ok(CemuDetectionPayload {
        app_found: app_path.is_some(),
        app_path,
        profiles_dir: profiles_dir.to_string_lossy().to_string(),
        profiles_dir_exists: profiles_dir.exists(),
        botw_profile_exists: profiles_dir.join("BotW_KBM.xml").exists(),
        controller0_exists: profiles_dir.join("controller0.xml").exists(),
    })
}

#[tauri::command]
fn auto_setup_cemu() -> Result<String, String> {
    let profiles_dir = cemu_profiles_path()?;
    fs::create_dir_all(&profiles_dir).map_err(|e| format!("Failed to create folder: {e}"))?;

    let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<emulated_controller>
	<type>Wii U Pro Controller</type>
	<controller>
		<api>DSUController</api>
		<uuid>0</uuid>
		<display_name>Controller 1</display_name>
		<rumble>0</rumble>
		<axis>
			<deadzone>0.1</deadzone>
			<range>1</range>
		</axis>
		<rotation>
			<deadzone>0.1</deadzone>
			<range>1</range>
		</rotation>
		<trigger>
			<deadzone>0.1</deadzone>
			<range>1</range>
		</trigger>
		<mappings>
			<entry><mapping>1</mapping><button>0</button></entry>
			<entry><mapping>2</mapping><button>1</button></entry>
			<entry><mapping>3</mapping><button>2</button></entry>
			<entry><mapping>4</mapping><button>3</button></entry>
			<entry><mapping>5</mapping><button>4</button></entry>
			<entry><mapping>6</mapping><button>5</button></entry>
			<entry><mapping>7</mapping><button>6</button></entry>
			<entry><mapping>8</mapping><button>7</button></entry>
			<entry><mapping>9</mapping><button>8</button></entry>
			<entry><mapping>10</mapping><button>9</button></entry>
			<entry><mapping>11</mapping><button>12</button></entry>
			<entry><mapping>12</mapping><button>13</button></entry>
			<entry><mapping>13</mapping><button>14</button></entry>
			<entry><mapping>14</mapping><button>15</button></entry>
			<entry><mapping>15</mapping><button>10</button></entry>
			<entry><mapping>16</mapping><button>11</button></entry>
			<entry><mapping>17</mapping><button>42</button></entry>
			<entry><mapping>18</mapping><button>48</button></entry>
			<entry><mapping>19</mapping><button>49</button></entry>
			<entry><mapping>20</mapping><button>43</button></entry>
			<entry><mapping>21</mapping><button>44</button></entry>
			<entry><mapping>22</mapping><button>50</button></entry>
			<entry><mapping>23</mapping><button>51</button></entry>
			<entry><mapping>24</mapping><button>45</button></entry>
		</mappings>
	</controller>
</emulated_controller>
"#;

    let botw_path = profiles_dir.join("BotW_KBM.xml");
    let slot0_path = profiles_dir.join("controller0.xml");
    fs::write(&botw_path, xml).map_err(|e| format!("Could not write BotW_KBM.xml: {e}"))?;
    fs::write(&slot0_path, xml).map_err(|e| format!("Could not write controller0.xml: {e}"))?;

    Ok(format!(
        "Wrote BotW_KBM.xml & controller0.xml to {}",
        profiles_dir.display()
    ))
}

#[tauri::command]
fn get_diagnostics() -> DiagnosticsPayload {
    let python_bin = if cfg!(target_os = "windows") {
        "python"
    } else {
        "python3"
    };

    let python_version = Command::new(python_bin)
        .arg("--version")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|_| "Not found".to_string());

    let pynput_ok = Command::new(python_bin)
        .args(["-c", "import pynput"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    let quartz_ok = Command::new(python_bin)
        .args(["-c", "import Quartz, AppKit"])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    let udp_port_free = UdpSocket::bind("127.0.0.1:26760").is_ok();
    let project_dir = find_project_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|e| e);

    DiagnosticsPayload {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        python_version,
        pynput_ok,
        quartz_ok,
        udp_port_free,
        project_dir,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let runtime = Arc::new(Mutex::new(BridgeRuntime::default()));
    let runtime_for_exit = Arc::clone(&runtime);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState { runtime })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            export_config,
            import_config,
            set_binding_mode,
            start_bridge,
            stop_bridge,
            get_status,
            get_cemu_profiles_dir,
            detect_cemu_install,
            auto_setup_cemu,
            get_diagnostics
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |_app_handle, event| {
            if let RunEvent::Exit = event {
                if let Ok(dir) = find_project_dir() {
                    let flag = dir.join(".binding_mode");
                    if flag.exists() {
                        let _ = fs::remove_file(flag);
                    }
                }
                if let Ok(mut rt) = runtime_for_exit.lock() {
                    if let Some(mut child) = rt.child.take() {
                        stop_child_gracefully(&mut child);
                    }
                }
            }
        });
}
