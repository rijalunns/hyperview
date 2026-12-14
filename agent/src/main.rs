mod config;
mod executor;
mod guardrail;
mod metrics;
mod protocol;

use config::{load_config, write_config, AGENT_VERSION, DEFAULT_CONF_PATH};
use executor::run_shell_command;
use metrics::{
    read_containers, read_cpu_cores, read_cpu_times, read_disk, read_hostname, read_ip, read_load1,
    read_logs, read_mem, read_net_bytes, read_os_name, read_processes, read_services,
    read_uptime_sec, round1, round2,
};
use protocol::{
    ContainerInfo, EnrollRequest, EnrollResponse, HeartbeatPayload, MetricsPayload, ServiceStatus,
    TasksResponse,
};
use std::collections::HashSet;
use std::env;
use std::path::PathBuf;
use std::process;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

fn build_http_client(timeout_secs: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(5))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
}

fn post_json<T: serde::Serialize>(
    client: &ureq::Agent,
    url: &str,
    token: Option<&str>,
    body: &T,
) -> Result<(), String> {
    let mut req = client
        .post(url)
        .set("Content-Type", "application/json")
        .set("User-Agent", &format!("hyperview-agent/{AGENT_VERSION}"));
    if let Some(tok) = token {
        req = req.set("X-Agent-Token", tok);
    }
    req.send_json(serde_json::to_value(body).map_err(|e| e.to_string())?)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn get_tasks(client: &ureq::Agent, url: &str, token: &str) -> Result<TasksResponse, String> {
    let resp = client
        .get(url)
        .set("X-Agent-Token", token)
        .set("User-Agent", &format!("hyperview-agent/{AGENT_VERSION}"))
        .call()
        .map_err(|e| e.to_string())?;
    resp.into_json::<TasksResponse>().map_err(|e| e.to_string())
}

fn print_usage() {
    eprintln!(
        "hyperview-agent {AGENT_VERSION}\n\
         Usage:\n\
           hyperview-agent [--conf /etc/hyperview/agent.conf]\n\
           hyperview-agent enroll --server URL [--name NAME] [--env lab] [--provider virtualbox] [--conf PATH]\n\
           hyperview-agent --version"
    );
}

fn cmd_enroll(args: &[String]) -> i32 {
    let mut server_url = String::new();
    let mut name = String::new();
    let mut env_name = "lab".to_string();
    let mut provider = "virtualbox".to_string();
    let mut conf_path = PathBuf::from(DEFAULT_CONF_PATH);

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--server" if i + 1 < args.len() => {
                server_url = args[i + 1].trim().trim_end_matches('/').to_string();
                i += 2;
            }
            "--name" if i + 1 < args.len() => {
                name = args[i + 1].clone();
                i += 2;
            }
            "--env" if i + 1 < args.len() => {
                env_name = args[i + 1].clone();
                i += 2;
            }
            "--provider" if i + 1 < args.len() => {
                provider = args[i + 1].clone();
                i += 2;
            }
            "--conf" if i + 1 < args.len() => {
                conf_path = PathBuf::from(&args[i + 1]);
                i += 2;
            }
            _ => i += 1,
        }
    }

    if server_url.is_empty() {
        eprintln!("Missing --server URL");
        print_usage();
        return 1;
    }

    let hostname = read_hostname();
    if name.trim().is_empty() {
        name = hostname.clone();
    }

    let req_body = EnrollRequest {
        name,
        hostname,
        ip: read_ip(),
        os: read_os_name(),
        env: env_name,
        provider,
        cpu_cores: read_cpu_cores(),
        agent_version: AGENT_VERSION.to_string(),
    };

    let client = build_http_client(15);
    let enroll_url = format!("{server_url}/api/agent/enroll");
    let resp = match client
        .post(&enroll_url)
        .set("Content-Type", "application/json")
        .set("User-Agent", &format!("hyperview-agent/{AGENT_VERSION}"))
        .send_json(serde_json::to_value(&req_body).unwrap_or_default())
    {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Enroll request failed ({enroll_url}): {e}");
            return 1;
        }
    };

    let parsed: EnrollResponse = match resp.into_json() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Invalid enroll response JSON: {e}");
            return 1;
        }
    };

    if let Err(e) = write_config(&conf_path, &server_url, &parsed.server_id, &parsed.agent_token)
    {
        eprintln!("{e}");
        return 1;
    }

    println!("{}", parsed.server_id);
    0
}

fn run_agent(conf_path: PathBuf) -> i32 {
    let cfg = match load_config(&conf_path) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };

    let shutdown_flag = Arc::new(AtomicBool::new(false));
    #[cfg(unix)]
    {
        let signal_flag = Arc::clone(&shutdown_flag);
        if let Err(e) = ctrlc::set_handler(move || {
            signal_flag.store(true, Ordering::SeqCst);
        }) {
            eprintln!("Warning: could not install signal handler: {e}");
        }
    }

    let client = build_http_client(10);
    let os_name = read_os_name();
    let ip_addr = read_ip();
    let cpu_cores = read_cpu_cores();

    let mut seen_logs: HashSet<String> = HashSet::new();
    let (mut prev_idle, mut prev_total) = read_cpu_times();
    let (mut prev_rx, mut prev_tx) = read_net_bytes();
    let mut prev_ts = Instant::now();

    let mut cached_services: Vec<ServiceStatus> = Vec::new();
    let mut cached_containers: Vec<ContainerInfo> = Vec::new();
    let mut tick: u64 = 0;

    let slice_ms = 200;
    let slices_per_tick = ((cfg.interval_sec.max(1) * 1000) / slice_ms).max(1);

    loop {
        for _ in 0..slices_per_tick {
            if shutdown_flag.load(Ordering::SeqCst) {
                let offline_url = format!("{}/api/agent/offline", cfg.server_url);
                let offline_client = build_http_client(3);
                let _ = post_json(
                    &offline_client,
                    &offline_url,
                    Some(&cfg.agent_token),
                    &serde_json::json!({}),
                );
                return 0;
            }
            thread::sleep(Duration::from_millis(slice_ms));
        }

        let now_ts = Instant::now();
        let dt = now_ts.duration_since(prev_ts).as_secs_f64().max(0.5);

        let (idle, total) = read_cpu_times();
        let d_total = total.saturating_sub(prev_total).max(1);
        let d_idle = idle.saturating_sub(prev_idle).min(d_total);
        let cpu_pct = round1((1.0 - (d_idle as f64 / d_total as f64)) * 100.0);
        prev_idle = idle;
        prev_total = total;

        let (rx, tx) = read_net_bytes();
        let net_in = round2((((rx.saturating_sub(prev_rx)) as f64 * 8.0) / dt) / 1_000_000.0);
        let net_out = round2((((tx.saturating_sub(prev_tx)) as f64 * 8.0) / dt) / 1_000_000.0);
        prev_rx = rx;
        prev_tx = tx;
        prev_ts = now_ts;

        let (ram_pct, swap_pct, ram_gb) = read_mem();
        let (disk_pct, disk_gb) = read_disk();
        let load1 = read_load1();
        let uptime_sec = read_uptime_sec();

        if tick % 3 == 0 {
            cached_services = read_services();
            cached_containers = read_containers();
        }
        tick = tick.wrapping_add(1);

        let payload = HeartbeatPayload {
            server_id: cfg.server_id.clone(),
            agent_version: AGENT_VERSION.to_string(),
            hostname: read_hostname(),
            ip: ip_addr.clone(),
            os: os_name.clone(),
            cpu_cores,
            ram_total_gb: ram_gb,
            disk_total_gb: disk_gb,
            uptime_sec,
            metrics: MetricsPayload {
                cpu: cpu_pct,
                ram: ram_pct,
                disk: disk_pct,
                swap: swap_pct,
                load1,
                net_in,
                net_out,
            },
            services: cached_services.clone(),
            processes: read_processes(),
            containers: cached_containers.clone(),
            logs: read_logs(&mut seen_logs),
        };

        let hb_url = format!("{}/api/agent/heartbeat", cfg.server_url);
        if let Err(e) = post_json(&client, &hb_url, Some(&cfg.agent_token), &payload) {
            eprintln!("Heartbeat error: {e}");
        }

        if shutdown_flag.load(Ordering::SeqCst) {
            continue;
        }

        let tasks_url = format!("{}/api/agent/tasks", cfg.server_url);
        if let Ok(tasks_res) = get_tasks(&client, &tasks_url, &cfg.agent_token) {
            for task in tasks_res.tasks {
                let res = run_shell_command(&task.command, 180);
                let result_url =
                    format!("{}/api/agent/tasks/{}/result", cfg.server_url, task.job_id);
                let res_client = build_http_client(15);
                if let Err(e) = post_json(&res_client, &result_url, Some(&cfg.agent_token), &res) {
                    eprintln!("Task result post error ({}): {e}", task.job_id);
                }
            }
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if let Some(first) = args.first().map(|s| s.as_str()) {
        match first {
            "--version" | "-V" => {
                println!("hyperview-agent {AGENT_VERSION}");
                return;
            }
            "--help" | "-h" => {
                print_usage();
                return;
            }
            "enroll" => {
                process::exit(cmd_enroll(&args[1..]));
            }
            _ => {}
        }
    }

    let mut conf_path = PathBuf::from(DEFAULT_CONF_PATH);
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--conf" && i + 1 < args.len() {
            conf_path = PathBuf::from(&args[i + 1]);
            i += 2;
        } else {
            i += 1;
        }
    }

    process::exit(run_agent(conf_path));
}
