use crate::protocol::{ContainerInfo, LogItem, ProcessInfo, ServiceStatus};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::process::{Command, Stdio};
use std::sync::OnceLock;

pub const WATCH_SERVICES: &[&str] = &[
    "ssh",
    "sshd",
    "nginx",
    "apache2",
    "mysql",
    "mariadb",
    "docker",
    "redis-server",
    "postgresql",
    "php8.1-fpm",
    "php8.2-fpm",
    "php8.3-fpm",
    "ufw",
    "hyperview-agent",
];

static JOURNAL_SVC_RE: OnceLock<Regex> = OnceLock::new();

pub fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

pub fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

pub fn truncate_chars(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        s.to_string()
    } else {
        s.chars().take(max_chars).collect()
    }
}

pub fn truncate_tail_utf8(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut start = s.len() - max_bytes;
    while start < s.len() && !s.is_char_boundary(start) {
        start += 1;
    }
    s[start..].to_string()
}

pub fn parse_proc_stat(content: &str) -> Option<(u64, u64)> {
    let first_line = content.lines().next()?;
    let mut parts = first_line.split_whitespace();
    let label = parts.next()?;
    if !label.starts_with("cpu") {
        return None;
    }
    let vals: Vec<u64> = parts.filter_map(|p| p.parse::<u64>().ok()).collect();
    if vals.len() < 4 {
        return None;
    }
    let idle = vals[3].saturating_add(vals.get(4).copied().unwrap_or(0));
    let total: u64 = vals.iter().sum();
    Some((idle, total))
}

pub fn read_cpu_times() -> (u64, u64) {
    fs::read_to_string("/proc/stat")
        .ok()
        .and_then(|s| parse_proc_stat(&s))
        .unwrap_or((0, 1))
}

pub fn parse_proc_net_dev(content: &str) -> (u64, u64) {
    let mut rx: u64 = 0;
    let mut tx: u64 = 0;
    for line in content.lines().skip(2) {
        let Some((iface, rest)) = line.split_once(':') else {
            continue;
        };
        if iface.trim() == "lo" {
            continue;
        }
        let cols: Vec<&str> = rest.split_whitespace().collect();
        if cols.len() >= 9 {
            rx = rx.saturating_add(cols[0].parse::<u64>().unwrap_or(0));
            tx = tx.saturating_add(cols[8].parse::<u64>().unwrap_or(0));
        }
    }
    (rx, tx)
}

pub fn read_net_bytes() -> (u64, u64) {
    fs::read_to_string("/proc/net/dev")
        .map(|s| parse_proc_net_dev(&s))
        .unwrap_or((0, 0))
}

pub fn parse_proc_meminfo(content: &str) -> (f64, f64, u64) {
    let mut info: HashMap<&str, u64> = HashMap::new();
    for line in content.lines() {
        if let Some((k, v)) = line.split_once(':') {
            if let Some(num_str) = v.split_whitespace().next() {
                if let Ok(val) = num_str.parse::<u64>() {
                    info.insert(k.trim(), val);
                }
            }
        }
    }

    let mem_total = info.get("MemTotal").copied().unwrap_or(1).max(1);
    let mem_avail = info
        .get("MemAvailable")
        .or_else(|| info.get("MemFree"))
        .copied()
        .unwrap_or(0);
    let used_mem = mem_total.saturating_sub(mem_avail);
    let ram_pct = round1((used_mem as f64 / mem_total as f64) * 100.0);

    let swap_total = info.get("SwapTotal").copied().unwrap_or(0);
    let swap_free = info.get("SwapFree").copied().unwrap_or(0);
    let swap_pct = if swap_total > 0 {
        round1((swap_total.saturating_sub(swap_free) as f64 / swap_total as f64) * 100.0)
    } else {
        0.0
    };

    let ram_gb = ((mem_total as f64) / (1024.0 * 1024.0)).round().max(1.0) as u64;
    (ram_pct, swap_pct, ram_gb)
}

pub fn read_mem() -> (f64, f64, u64) {
    fs::read_to_string("/proc/meminfo")
        .map(|s| parse_proc_meminfo(&s))
        .unwrap_or((0.0, 0.0, 2))
}

#[cfg(unix)]
pub fn read_disk() -> (f64, u64) {
    use std::ffi::CString;
    let Ok(c_path) = CString::new("/") else {
        return (0.0, 1);
    };
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut st) };
    if rc != 0 {
        return (0.0, 1);
    }
    let frsize = (st.f_frsize as u128).max(1);
    let total = (st.f_blocks as u128) * frsize;
    let avail = (st.f_bavail as u128) * frsize;
    let used = total.saturating_sub(avail);
    let pct = if total > 0 {
        round1((used as f64 / total as f64) * 100.0)
    } else {
        0.0
    };
    let gb = ((total as f64) / (1024.0 * 1024.0 * 1024.0))
        .round()
        .max(1.0) as u64;
    (pct, gb)
}

#[cfg(not(unix))]
pub fn read_disk() -> (f64, u64) {
    (0.0, 1)
}

pub fn read_load1() -> f64 {
    fs::read_to_string("/proc/loadavg")
        .ok()
        .and_then(|s| s.split_whitespace().next().and_then(|n| n.parse::<f64>().ok()))
        .map(round2)
        .unwrap_or(0.0)
}

pub fn read_uptime_sec() -> u64 {
    fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|s| s.split_whitespace().next().and_then(|n| n.parse::<f64>().ok()))
        .map(|v| v.max(0.0) as u64)
        .unwrap_or(0)
}

pub fn parse_os_release(content: &str) -> String {
    for line in content.lines() {
        if let Some(rest) = line.strip_prefix("PRETTY_NAME=") {
            let trimmed = rest.trim().trim_matches('"').trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    "Linux".to_string()
}

pub fn read_os_name() -> String {
    fs::read_to_string("/etc/os-release")
        .map(|s| parse_os_release(&s))
        .unwrap_or_else(|_| "Linux".to_string())
}

pub fn read_hostname() -> String {
    if let Ok(name) = fs::read_to_string("/etc/hostname") {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Ok(out) = Command::new("hostname").output() {
        if out.status.success() {
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !s.is_empty() {
                return s;
            }
        }
    }
    "linux-vm".to_string()
}

pub fn read_ip() -> String {
    if let Ok(out) = Command::new("hostname").arg("-I").output() {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(first) = text.split_whitespace().next() {
                return first.to_string();
            }
        }
    }
    "127.0.0.1".to_string()
}

pub fn read_cpu_cores() -> usize {
    std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1)
        .max(1)
}

fn split_ps_line(line: &str) -> Option<(u32, String, f64, f64, String)> {
    let mut rest = line.trim_start();
    let mut fixed: [&str; 4] = [""; 4];
    for slot in &mut fixed {
        let idx = rest.find(char::is_whitespace)?;
        *slot = &rest[..idx];
        rest = rest[idx..].trim_start();
    }
    if rest.is_empty() {
        return None;
    }
    let pid = fixed[0].parse::<u32>().ok()?;
    let user = fixed[1].to_string();
    let cpu = fixed[2].parse::<f64>().ok()?;
    let mem = fixed[3].parse::<f64>().ok()?;
    Some((pid, user, cpu, mem, truncate_chars(rest.trim_end(), 160)))
}

pub fn parse_ps_output(content: &str) -> Vec<ProcessInfo> {
    content
        .lines()
        .skip(1)
        .take(10)
        .filter_map(|line| {
            let (pid, user, cpu, mem, command) = split_ps_line(line)?;
            Some(ProcessInfo {
                pid,
                user,
                cpu,
                mem,
                command,
            })
        })
        .collect()
}

pub fn read_processes() -> Vec<ProcessInfo> {
    let Ok(out) = Command::new("ps")
        .args(["-eo", "pid,user,%cpu,%mem,args", "--sort=-%cpu"])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    parse_ps_output(&String::from_utf8_lossy(&out.stdout))
}

pub fn read_services() -> Vec<ServiceStatus> {
    let mut svcs = Vec::new();
    for &name in WATCH_SERVICES {
        let Ok(out) = Command::new("systemctl")
            .args(["is-active", name])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .output()
        else {
            continue;
        };
        let state = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if state == "active" || state == "activating" {
            svcs.push(ServiceStatus {
                name: name.to_string(),
                status: "running".to_string(),
            });
        } else if (state == "inactive" || state == "failed") && name != "hyperview-agent" {
            let exists = Command::new("systemctl")
                .args(["cat", name])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if exists {
                svcs.push(ServiceStatus {
                    name: name.to_string(),
                    status: if state == "failed" {
                        "failed".to_string()
                    } else {
                        "stopped".to_string()
                    },
                });
            }
        }
    }
    svcs
}

pub fn parse_docker_output(ps_out: &str, stats_out: &str) -> Vec<ContainerInfo> {
    let mut stats_map: HashMap<String, (String, String, String)> = HashMap::new();
    for line in stats_out.lines() {
        let parts: Vec<&str> = line.trim().split("||").collect();
        if parts.len() >= 4 {
            stats_map.insert(
                parts[0].to_string(),
                (
                    parts[1].to_string(),
                    parts[2].to_string(),
                    parts[3].to_string(),
                ),
            );
        }
    }

    let mut containers = Vec::new();
    for line in ps_out.lines() {
        let parts: Vec<&str> = line.trim().split("||").collect();
        if parts.len() < 5 {
            continue;
        }
        let cid = truncate_chars(parts[0], 12);
        let cname = parts[1].to_string();
        let image = parts[2].to_string();
        let state = parts[3].to_string();
        let status = parts[4].to_string();
        let (cpu, mem, mem_usage) = stats_map
            .get(&cname)
            .cloned()
            .unwrap_or_else(|| ("0.00%".to_string(), "0.00%".to_string(), "—".to_string()));
        containers.push(ContainerInfo {
            id: cid,
            name: cname,
            image,
            state,
            status,
            cpu,
            mem,
            mem_usage,
        });
        if containers.len() >= 30 {
            break;
        }
    }
    containers
}

pub fn read_containers() -> Vec<ContainerInfo> {
    let Ok(ps_out) = Command::new("docker")
        .args([
            "ps",
            "-a",
            "--format",
            "{{.ID}}||{{.Names}}||{{.Image}}||{{.State}}||{{.Status}}",
        ])
        .stderr(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    if !ps_out.status.success() {
        return Vec::new();
    }

    let stats_str = Command::new("docker")
        .args([
            "stats",
            "--no-stream",
            "--format",
            "{{.Name}}||{{.CPUPerc}}||{{.MemPerc}}||{{.MemUsage}}",
        ])
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
        .unwrap_or_default();

    parse_docker_output(&String::from_utf8_lossy(&ps_out.stdout), &stats_str)
}

pub fn parse_journal_lines(content: &str, seen: &mut HashSet<String>) -> Vec<LogItem> {
    let svc_re = JOURNAL_SVC_RE.get_or_init(|| {
        Regex::new(r"\s([a-zA-Z0-9_.-]+)(?:\[\d+\])?:").expect("valid journal regex")
    });

    let mut items = Vec::new();
    for raw in content.lines() {
        let line = raw.trim();
        if line.is_empty() || seen.contains(line) {
            continue;
        }
        seen.insert(line.to_string());
        let low = line.to_lowercase();
        let level = if low.contains("error") || low.contains("failed") || low.contains("crit") {
            "error"
        } else if low.contains("warn") {
            "warn"
        } else {
            "info"
        };
        let service = svc_re
            .captures(line)
            .and_then(|c| c.get(1))
            .map(|m| truncate_chars(m.as_str(), 48))
            .unwrap_or_else(|| "systemd".to_string());

        items.push(LogItem {
            service,
            level: level.to_string(),
            message: truncate_chars(line, 500),
        });
    }

    if seen.len() > 300 {
        seen.clear();
    }
    items
}

pub fn read_logs(seen: &mut HashSet<String>) -> Vec<LogItem> {
    let Ok(out) = Command::new("journalctl")
        .args(["-n", "12", "--no-pager", "-o", "short-iso"])
        .stderr(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    parse_journal_lines(&String::from_utf8_lossy(&out.stdout), seen)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_proc_stat() {
        let sample = "cpu  100 10 50 800 40 0 0 0 0 0\ncpu0 50 5 25 400 20 0 0 0 0 0\n";
        let (idle, total) = parse_proc_stat(sample).expect("cpu line");
        assert_eq!(idle, 840);
        assert_eq!(total, 1000);
    }

    #[test]
    fn parses_proc_meminfo() {
        let sample = "\
MemTotal:        2048000 kB
MemFree:          200000 kB
MemAvailable:    1024000 kB
SwapTotal:       1000000 kB
SwapFree:         750000 kB
";
        let (ram_pct, swap_pct, ram_gb) = parse_proc_meminfo(sample);
        assert_eq!(ram_pct, 50.0);
        assert_eq!(swap_pct, 25.0);
        assert_eq!(ram_gb, 2);
    }

    #[test]
    fn parses_proc_net_dev_skips_loopback() {
        let sample = "\
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999999   10    0    0    0     0          0         0   999999   10    0    0    0     0       0          0
  eth0:   1000   10    0    0    0     0          0         0     2000   10    0    0    0     0       0          0
  ens3:    500    5    0    0    0     0          0         0      250    5    0    0    0     0       0          0
";
        assert_eq!(parse_proc_net_dev(sample), (1500, 2250));
    }

    #[test]
    fn parses_os_release() {
        let sample = "NAME=\"Ubuntu\"\nPRETTY_NAME=\"Ubuntu 24.04.1 LTS\"\n";
        assert_eq!(parse_os_release(sample), "Ubuntu 24.04.1 LTS");
    }

    #[test]
    fn parses_ps_output() {
        let sample = "\
  PID USER     %CPU %MEM COMMAND
 1234 root      4.2  1.5 /usr/bin/python3 /opt/app.py --port 8000
  555 www-data  0.1  0.3 nginx: worker process
";
        let procs = parse_ps_output(sample);
        assert_eq!(procs.len(), 2);
        assert_eq!(procs[0].pid, 1234);
        assert_eq!(procs[0].user, "root");
        assert_eq!(procs[0].cpu, 4.2);
        assert_eq!(procs[0].command, "/usr/bin/python3 /opt/app.py --port 8000");
    }

    #[test]
    fn parses_docker_ps_and_stats() {
        let ps = "abcdef1234567890||web||nginx:latest||running||Up 2 hours\n112233445566||db||postgres:16||exited||Exited (0)\n";
        let stats = "web||1.25%||3.40%||42MiB / 2GiB\n";
        let containers = parse_docker_output(ps, stats);
        assert_eq!(containers.len(), 2);
        assert_eq!(containers[0].id, "abcdef123456");
        assert_eq!(containers[0].cpu, "1.25%");
        assert_eq!(containers[1].mem_usage, "—");
    }

    #[test]
    fn parses_journal_and_deduplicates() {
        let mut seen = HashSet::new();
        let sample = "\
2026-12-14T14:00:00+0000 vm1 sshd[812]: Failed password for root
2026-12-14T14:00:01+0000 vm1 nginx[101]: Warning high worker load
";
        let first = parse_journal_lines(sample, &mut seen);
        assert_eq!(first.len(), 2);
        assert_eq!(first[0].service, "sshd");
        assert_eq!(first[0].level, "error");
        assert_eq!(first[1].service, "nginx");
        assert_eq!(first[1].level, "warn");

        let second = parse_journal_lines(sample, &mut seen);
        assert!(second.is_empty());
    }

    #[test]
    fn truncates_tail_on_utf8_boundary() {
        let text = "abcéfg";
        // "é" starts at byte index 3 (2 bytes long); last 4 bytes is exact char boundary -> "éfg",
        // while last 3 bytes lands mid-char and advances to "fg".
        assert_eq!(truncate_tail_utf8(text, 4), "éfg");
        assert_eq!(truncate_tail_utf8(text, 3), "fg");
        assert_eq!(truncate_tail_utf8("hello", 10), "hello");
    }
}
