use tauri::Manager;

#[cfg(target_os = "windows")]
use std::sync::Mutex;
#[cfg(target_os = "windows")]
use std::time::{Duration, Instant};
#[cfg(target_os = "windows")]
use std::io::{Read, Write};
#[cfg(target_os = "windows")]
use std::net::{SocketAddr, TcpStream};
#[cfg(target_os = "windows")]
use std::path::PathBuf;
#[cfg(target_os = "windows")]
use std::process::{Child, Command, Stdio};

#[cfg(target_os = "android")]
mod android_plugin {
    use tauri::plugin::{PluginApi, PluginHandle};
    use tauri::{AppHandle, Wry};

    pub struct DownloadHandle(pub PluginHandle<Wry>);

    pub fn init<C: serde::de::DeserializeOwned>(
        _app: &AppHandle<Wry>,
        api: PluginApi<Wry, C>,
    ) -> Result<DownloadHandle, Box<dyn std::error::Error>> {
        let handle = api.register_android_plugin("com.localshare.app", "DownloadPlugin")?;
        Ok(DownloadHandle(handle))
    }
}

#[cfg(target_os = "windows")]
struct ServerProcess(Mutex<Option<Child>>);

#[cfg(target_os = "windows")]
impl ServerProcess {
    fn kill(&self) {
        if let Ok(mut guard) = self.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[cfg(target_os = "windows")]
impl Drop for ServerProcess {
    fn drop(&mut self) {
        self.kill();
    }
}

fn mobile_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("localshare")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                let handle = android_plugin::init(app, api)?;
                app.manage(handle);
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = (app, api);
            }
            Ok(())
        })
        .build()
}

/// DownloadManager bridge used by the mobile UI on Android.
#[tauri::command]
fn native_download(
    app: tauri::AppHandle,
    url: String,
    file_name: String,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let handle = app.state::<android_plugin::DownloadHandle>();
        handle
            .0
            .run_mobile_plugin::<()>(
                "download",
                serde_json::json!({ "url": url, "fileName": file_name }),
            )
            .map(|_| ())
            .map_err(|err| err.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, url, file_name);
        Err("Native download is only available on Android.".to_string())
    }
}

#[cfg(target_os = "windows")]
fn http_get(port: u16, path: &str) -> Option<String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(700)));
    stream
        .write_all(
            format!(
                "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
            )
            .as_bytes(),
        )
        .ok()?;
    let mut buffer = Vec::new();
    stream.read_to_end(&mut buffer).ok()?;
    Some(String::from_utf8_lossy(&buffer).into_owned())
}

#[cfg(target_os = "windows")]
fn is_localshare_running(port: u16) -> bool {
    http_get(port, "/api/info")
        .map(|body| body.contains("\"noServerTransferStorage\":true"))
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn find_server_dir(app: &tauri::App) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("server"));
        candidates.push(resource_dir.join("resources").join("server"));
    }
    if let Ok(exe_dir) = app.path().executable_dir() {
        candidates.push(exe_dir.join("server"));
        candidates.push(exe_dir.join("resources").join("server"));
    }
    candidates
        .into_iter()
        .find(|dir| dir.join("server.js").is_file() && dir.join("node.exe").is_file())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(mobile_plugin())
        .invoke_handler(tauri::generate_handler![native_download])
        .setup(|app| {
            #[cfg(target_os = "android")]
            {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                }
            }

            #[cfg(target_os = "windows")]
            {
                let port: u16 = 3000;
                let handle = app.handle().clone();
                let server_dir = find_server_dir(app)
                    .ok_or("The bundled LocalShare server files are missing from the installation.")?;
                if !is_localshare_running(port) {
                    let data_dir = app.path().app_local_data_dir()?;
                    std::fs::create_dir_all(&data_dir)?;
                    let mut command = Command::new(server_dir.join("node.exe"));
                    command
                        .arg("server.js")
                        .current_dir(&server_dir)
                        .env("PORT", port.to_string())
                        .env("HTTPS_PORT", "3443")
                        .env("LOCALSHARE_DATA_DIR", &data_dir)
                        .env("LOCALSHARE_SHOW_HOST_KEY", "1")
                        .env_remove("NODE_OPTIONS")
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null());
                    #[cfg(target_os = "windows")]
                    {
                        use std::os::windows::process::CommandExt;
                        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
                    }
                    let child = command
                        .spawn()
                        .map_err(|err| format!("Could not start the bundled LocalShare server: {err}"))?;
                    app.manage(ServerProcess(Mutex::new(Some(child))));
                }

                std::thread::spawn(move || {
                    let deadline = Instant::now() + Duration::from_secs(15);
                    while Instant::now() < deadline {
                        if is_localshare_running(port) {
                            if let Some(window) = handle.get_webview_window("main") {
                                let _ = window.eval(&format!(
                                    "window.location.replace('http://127.0.0.1:{port}/desktop');"
                                ));
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(120));
                    }
                    if let Some(window) = handle.get_webview_window("main") {
                        let _ = window.eval(
                            "document.body && (document.querySelector('.splash span').textContent = 'Could not start the local server. Check that port 3000 is free, then reopen LocalShare.');",
                        );
                        let _ = window.show();
                    }
                });
            }

            Ok(())
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building LocalShare");
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            #[cfg(target_os = "windows")]
            {
                if let Some(process) = app_handle.try_state::<ServerProcess>() {
                    process.kill();
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                let _ = app_handle;
            }
        }
    });
}
