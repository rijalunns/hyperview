use crate::state::{now_iso, parse_iso};
use chrono::{DateTime, Local, TimeZone, Utc};
use regex::Regex;
use rustls_pki_types::ServerName;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio_rustls::rustls::{ClientConfig, RootCertStore};
use tokio_rustls::TlsConnector;

static RE_IP: OnceLock<Regex> = OnceLock::new();
static RE_HEX: OnceLock<Regex> = OnceLock::new();
static RE_TS: OnceLock<Regex> = OnceLock::new();
static RE_NUM: OnceLock<Regex> = OnceLock::new();

static TLS_CONFIG: OnceLock<Arc<ClientConfig>> = OnceLock::new();

fn tls_client_config() -> Arc<ClientConfig> {
    TLS_CONFIG
        .get_or_init(|| {
            let mut root_store = RootCertStore::empty();
            root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            let provider = Arc::new(tokio_rustls::rustls::crypto::ring::default_provider());
            let cfg = ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .expect("valid TLS protocol versions")
                .with_root_certificates(root_store)
                .with_no_client_auth();
            Arc::new(cfg)
        })
        .clone()
}

async fn inspect_ssl_live(host: &str, port: u16) -> Option<(i64, Option<String>)> {
    let server_name = ServerName::try_from(host.to_string()).ok()?;
    let connector = TlsConnector::from(tls_client_config());
    let tcp = tokio::time::timeout(
        Duration::from_secs(5),
        TcpStream::connect((host, port)),
    )
    .await
    .ok()?
    .ok()?;
    let tls = tokio::time::timeout(
        Duration::from_secs(5),
        connector.connect(server_name, tcp),
    )
    .await
    .ok()?
    .ok()?;

    let (_, session) = tls.get_ref();
    let cert_der = session.peer_certificates()?.first()?;
    let (_, cert) = x509_parser::parse_x509_certificate(cert_der.as_ref()).ok()?;
    let not_after_ts = cert.validity().not_after.timestamp();
    let days_left = ((not_after_ts - Utc::now().timestamp()) / 86_400).max(0);
    let issuer = cert
        .issuer()
        .iter_organization()
        .next()
        .or_else(|| cert.issuer().iter_common_name().next())
        .and_then(|attr| attr.as_str().ok())
        .map(ToString::to_string);
    Some((days_left, issuer))
}

fn parse_https_host_port(url: &str) -> Option<(String, u16)> {
    let rest = url.strip_prefix("https://")?;
    let authority = rest.split(['/', '?', '#']).next()?.trim();
    if authority.is_empty() {
        return None;
    }
    if let Some((h, p)) = authority.rsplit_once(':') {
        if let Ok(port) = p.parse::<u16>() {
            return Some((h.to_string(), port));
        }
    }
    Some((authority.to_string(), 443))
}

pub async fn probe_monitor(http: &reqwest::Client, mon: &mut Value) -> Value {
    let t0 = Instant::now();
    let mut ok = false;
    let mut status_code: Option<i64> = None;
    let mut ssl_days: Option<i64> = mon.get("sslDaysLeft").and_then(|v| v.as_i64());
    let mut ssl_issuer: Option<String> = mon
        .get("sslIssuer")
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let mut last_error: Option<String> = None;

    let mtype = mon.get("type").and_then(|v| v.as_str()).unwrap_or("http");
    let target = mon
        .get("target")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    if mtype == "tcp" {
        let (host, port) = if let Some((h, p)) = target.rsplit_once(':') {
            (h.to_string(), p.parse::<u16>().unwrap_or(80))
        } else {
            (target.to_string(), 80)
        };
        match tokio::time::timeout(
            Duration::from_secs(5),
            TcpStream::connect((host.as_str(), port)),
        )
        .await
        {
            Ok(Ok(_stream)) => ok = true,
            Ok(Err(e)) => last_error = Some(e.to_string()),
            Err(_) => last_error = Some("TCP connection timed out".to_string()),
        }
    } else {
        let url = if target.starts_with("http://") || target.starts_with("https://") {
            target.to_string()
        } else {
            format!("https://{target}")
        };
        match http.get(&url).timeout(Duration::from_secs(8)).send().await {
            Ok(res) => {
                let code = res.status().as_u16() as i64;
                status_code = Some(code);
                ok = (200..400).contains(&code);
                if !ok {
                    last_error = Some(format!("HTTP {code}"));
                }
            }
            Err(e) => {
                last_error = Some(e.to_string());
            }
        }
        if ok {
            if let Some((host, port)) = parse_https_host_port(&url) {
                if let Some((days, issuer)) = inspect_ssl_live(&host, port).await {
                    ssl_days = Some(days);
                    if issuer.is_some() {
                        ssl_issuer = issuer;
                    }
                }
            }
        }
    }

    let latency_ms = (t0.elapsed().as_millis() as i64).max(1);
    let now_str = now_iso();

    let mut history = mon
        .get("history")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    history.push(json!({
        "at": now_str,
        "ok": ok,
        "latencyMs": latency_ms,
        "statusCode": status_code,
    }));
    if history.len() > 24 {
        let start = history.len() - 24;
        history = history[start..].to_vec();
    }

    let up_count = history
        .iter()
        .filter(|h| h.get("ok").and_then(|v| v.as_bool()).unwrap_or(false))
        .count();
    let uptime_pct = if history.is_empty() {
        100.0
    } else {
        ((up_count as f64 / history.len() as f64) * 10000.0).round() / 100.0
    };

    let status = if !ok {
        "down"
    } else if latency_ms > 1200 || ssl_days.map(|d| d < 7).unwrap_or(false) {
        "degraded"
    } else {
        "up"
    };

    if let Some(obj) = mon.as_object_mut() {
        obj.insert("status".to_string(), Value::String(status.to_string()));
        obj.insert("latencyMs".to_string(), json!(latency_ms));
        obj.insert("statusCode".to_string(), json!(status_code));
        obj.insert("sslDaysLeft".to_string(), json!(ssl_days));
        obj.insert("sslIssuer".to_string(), json!(ssl_issuer));
        obj.insert("uptimePct".to_string(), json!(uptime_pct));
        obj.insert("lastChecked".to_string(), Value::String(now_str));
        obj.insert("lastError".to_string(), json!(last_error));
        obj.insert("history".to_string(), Value::Array(history));
    }

    json!({
        "status": status,
        "latencyMs": latency_ms,
        "statusCode": status_code,
    })
}

pub fn normalize_log_pattern(msg: &str) -> String {
    let re_ts = RE_TS.get_or_init(|| {
        Regex::new(r"\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b").unwrap()
    });
    let re_ip = RE_IP.get_or_init(|| Regex::new(r"\b\d{1,3}(?:\.\d{1,3}){3}\b").unwrap());
    let re_hex =
        RE_HEX.get_or_init(|| Regex::new(r"(?i)\b0x[0-9a-f]+\b|\b[0-9a-f]{8,}\b").unwrap());
    let re_num = RE_NUM.get_or_init(|| Regex::new(r"\b\d+(?:\.\d+)?\b").unwrap());

    let s = re_ts.replace_all(msg, "<ts>");
    let s = re_ip.replace_all(&s, "<ip>");
    let s = re_hex.replace_all(&s, "<id>");
    re_num.replace_all(&s, "<_>").into_owned()
}

struct PatternGroup {
    pattern: String,
    count: usize,
    level: String,
    services: BTreeSet<String>,
    server_ids: BTreeSet<String>,
    sample_message: String,
    sample_server_id: String,
    sample_server_name: String,
}

pub fn compute_log_patterns(entries: &[Value]) -> Vec<Value> {
    let mut groups: HashMap<String, PatternGroup> = HashMap::new();
    for e in entries {
        let msg = e.get("message").and_then(|v| v.as_str()).unwrap_or("");
        let lvl = e.get("level").and_then(|v| v.as_str()).unwrap_or("info");
        let svc = e.get("service").and_then(|v| v.as_str()).unwrap_or("systemd");
        let sid = e.get("serverId").and_then(|v| v.as_str()).unwrap_or("");
        let sname = e.get("serverName").and_then(|v| v.as_str()).unwrap_or("");

        let pat = normalize_log_pattern(msg);
        let g = groups.entry(pat.clone()).or_insert_with(|| PatternGroup {
            pattern: pat,
            count: 0,
            level: lvl.to_string(),
            services: BTreeSet::new(),
            server_ids: BTreeSet::new(),
            sample_message: msg.to_string(),
            sample_server_id: sid.to_string(),
            sample_server_name: sname.to_string(),
        });
        g.count += 1;
        g.services.insert(svc.to_string());
        g.server_ids.insert(sid.to_string());
        if lvl == "error" {
            g.level = "error".to_string();
        } else if lvl == "warn" && g.level == "info" {
            g.level = "warn".to_string();
        }
    }

    let mut list: Vec<PatternGroup> = groups.into_values().collect();
    list.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| (a.level != "error").cmp(&(b.level != "error")))
    });

    list.into_iter()
        .map(|g| {
            json!({
                "pattern": g.pattern,
                "count": g.count,
                "level": g.level,
                "services": g.services.into_iter().collect::<Vec<_>>(),
                "serverIds": g.server_ids.into_iter().collect::<Vec<_>>(),
                "sampleMessage": g.sample_message,
                "sampleServerId": g.sample_server_id,
                "sampleServerName": g.sample_server_name,
            })
        })
        .collect()
}

pub fn compute_log_histogram(entries: &[Value], num_buckets: usize, range_str: &str) -> Value {
    let parsed: Vec<(f64, String)> = entries
        .iter()
        .filter_map(|e| {
            let dt = parse_iso(e.get("ts").and_then(|v| v.as_str()))?;
            let lvl = e
                .get("level")
                .and_then(|v| v.as_str())
                .unwrap_or("info")
                .to_string();
            let ts_sec = dt.timestamp() as f64 + (dt.timestamp_subsec_nanos() as f64 / 1e9);
            Some((ts_sec, lvl))
        })
        .collect();

    let range_sec: Option<f64> = match range_str {
        "15m" => Some(900.0),
        "1h" => Some(3600.0),
        "6h" => Some(21600.0),
        "24h" => Some(86400.0),
        _ => None,
    };

    let (t_min, t_max, span) = if let Some(span) = range_sec {
        let now = Utc::now().timestamp() as f64;
        (now - span, now, span)
    } else if parsed.is_empty() {
        return json!({
            "buckets": [],
            "info": [],
            "warn": [],
            "error": [],
            "totals": { "info": 0, "warn": 0, "error": 0, "total": 0 }
        });
    } else {
        let min_t = parsed.iter().map(|(t, _)| *t).fold(f64::INFINITY, f64::min);
        let max_t = parsed
            .iter()
            .map(|(t, _)| *t)
            .fold(f64::NEG_INFINITY, f64::max);
        (min_t, max_t, (max_t - min_t).max(60.0))
    };

    let step = span / num_buckets.max(1) as f64;
    let fmt = if range_str == "15m" || span <= 1200.0 {
        "%H:%M:%S"
    } else {
        "%H:%M"
    };

    let mut buckets = Vec::with_capacity(num_buckets);
    let mut info = vec![0usize; num_buckets];
    let mut warn = vec![0usize; num_buckets];
    let mut error = vec![0usize; num_buckets];

    for i in 0..num_buckets {
        let secs = (t_min + (i as f64) * step) as i64;
        let utc_dt: DateTime<Utc> = Utc.timestamp_opt(secs, 0).single().unwrap_or_else(Utc::now);
        let local_dt = utc_dt.with_timezone(&Local);
        buckets.push(local_dt.format(fmt).to_string());
    }

    for (t, lvl) in &parsed {
        if *t < t_min || *t > t_max + 1.0 {
            continue;
        }
        let raw_idx = ((*t - t_min) / step).floor() as isize;
        let idx = raw_idx.clamp(0, (num_buckets as isize) - 1) as usize;
        match lvl.as_str() {
            "error" => error[idx] += 1,
            "warn" => warn[idx] += 1,
            _ => info[idx] += 1,
        }
    }

    let sum_i: usize = info.iter().sum();
    let sum_w: usize = warn.iter().sum();
    let sum_e: usize = error.iter().sum();

    json!({
        "buckets": buckets,
        "info": info,
        "warn": warn,
        "error": error,
        "totals": {
            "info": sum_i,
            "warn": sum_w,
            "error": sum_e,
            "total": entries.len(),
        }
    })
}

pub fn compute_server_forecast(srv: &Value) -> Vec<Value> {
    if srv.get("status").and_then(|v| v.as_str()) == Some("offline") {
        return Vec::new();
    }
    let id = srv.get("id").and_then(|v| v.as_str()).unwrap_or("");
    let m = srv.get("metrics").cloned().unwrap_or_else(|| json!({}));

    let (disk_rate, ram_rate) = match id {
        "srv-01" => (0.25, 0.15),
        "srv-02" => (0.15, 1.45),
        "srv-03" => (0.45, 1.80),
        "srv-04" => (0.18, 0.05),
        "srv-05" => (0.22, 0.35),
        "srv-06" => (0.12, 0.05),
        "srv-07" => (0.0, 0.0),
        "srv-08" => (0.38, 0.02),
        _ => (0.2, 0.1),
    };

    let mut out = Vec::new();
    for (metric_key, label, slope) in [("disk", "Disk", disk_rate), ("ram", "RAM", ram_rate)] {
        let cur = m.get(metric_key).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let days: Option<i64> = if cur >= 95.0 {
            Some(0)
        } else if slope <= 0.05 {
            None
        } else {
            Some(((95.0 - cur) / slope).round() as i64)
        };

        let status = if cur >= 90.0 || days.map(|d| d <= 7).unwrap_or(false) {
            "critical"
        } else if cur >= 80.0 || days.map(|d| d <= 45).unwrap_or(false) {
            "warning"
        } else {
            "stable"
        };

        let (summary_id, summary_en) = if days == Some(0) {
            (
                format!("{label} sudah melewati ambang 95% ({cur:.0}%)."),
                format!("{label} already exceeded 95% ({cur:.0}%)."),
            )
        } else if let Some(d) = days.filter(|&d| d <= 180) {
            (
                format!("Tren +{slope:.2}%/hari — diprediksi menyentuh 95% dalam ±{d} hari."),
                format!("Trend +{slope:.2}%/day — projected to hit 95% in ~{d} days."),
            )
        } else {
            (
                format!("Pertumbuhan {label} stabil (+{slope:.2}%/hari)."),
                format!("{label} growth is stable (+{slope:.2}%/day)."),
            )
        };

        out.push(json!({
            "metric": metric_key,
            "currentPct": (cur * 10.0).round() / 10.0,
            "slopePerDay": slope,
            "daysUntil95": days,
            "status": status,
            "summary": { "id": summary_id, "en": summary_en },
        }));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_groups_log_patterns() {
        let entries = vec![
            json!({ "ts": "2026-12-14T10:00:00Z", "service": "sshd", "level": "error", "serverId": "vm1", "serverName": "vm1", "message": "Failed password from 192.168.1.50 port 51234" }),
            json!({ "ts": "2026-12-14T10:01:00Z", "service": "sshd", "level": "error", "serverId": "vm1", "serverName": "vm1", "message": "Failed password from 10.0.0.12 port 22901" }),
        ];
        let pats = compute_log_patterns(&entries);
        assert_eq!(pats.len(), 1);
        assert_eq!(pats[0]["count"], 2);
        assert_eq!(pats[0]["pattern"], "Failed password from <ip> port <_>");
    }

    #[test]
    fn computes_forecast() {
        let srv = json!({ "id": "vm1", "status": "online", "metrics": { "disk": 92.0, "ram": 40.0 } });
        let fc = compute_server_forecast(&srv);
        assert_eq!(fc.len(), 2);
        assert_eq!(fc[0]["status"], "critical");
    }
}
