use std::fs;
use std::path::Path;

pub const DEFAULT_CONF_PATH: &str = "/etc/hyperview/agent.conf";
pub const AGENT_VERSION: &str = "0.2.0-rs";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentConfig {
    pub server_url: String,
    pub server_id: String,
    pub agent_token: String,
    pub interval_sec: u64,
}

pub fn parse_config_str(content: &str) -> Result<AgentConfig, String> {
    let mut server_url = String::new();
    let mut server_id = String::new();
    let mut agent_token = String::new();
    let mut interval_sec: u64 = 2;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim();
            let val = v.trim();
            match key {
                "SERVER_URL" => server_url = val.trim_end_matches('/').to_string(),
                "SERVER_ID" => server_id = val.to_string(),
                "AGENT_TOKEN" => agent_token = val.to_string(),
                "INTERVAL_SEC" => {
                    if let Ok(parsed) = val.parse::<u64>() {
                        if parsed >= 1 {
                            interval_sec = parsed;
                        }
                    }
                }
                _ => {}
            }
        }
    }

    if server_url.is_empty() || agent_token.is_empty() {
        return Err("Missing SERVER_URL or AGENT_TOKEN in config".to_string());
    }

    Ok(AgentConfig {
        server_url,
        server_id,
        agent_token,
        interval_sec,
    })
}

pub fn load_config(path: &Path) -> Result<AgentConfig, String> {
    let content = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read config {}: {e}", path.display()))?;
    parse_config_str(&content)
}

pub fn write_config(
    path: &Path,
    server_url: &str,
    server_id: &str,
    agent_token: &str,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create dir {}: {e}", parent.display()))?;
        }
    }

    let clean_url = server_url.trim().trim_end_matches('/');
    let body = format!(
        "SERVER_URL={clean_url}\nSERVER_ID={server_id}\nAGENT_TOKEN={agent_token}\nINTERVAL_SEC=2\n"
    );
    fs::write(path, body).map_err(|e| format!("Failed to write config {}: {e}", path.display()))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        fs::set_permissions(path, perms)
            .map_err(|e| format!("Failed to chmod 600 {}: {e}", path.display()))?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_config_and_strips_slash() {
        let raw = r#"
# HyperView config
SERVER_URL=http://192.168.1.3:8000/
SERVER_ID=vm-123abc
AGENT_TOKEN=hv_agt_secret
INTERVAL_SEC=5
"#;
        let cfg = parse_config_str(raw).expect("valid config");
        assert_eq!(cfg.server_url, "http://192.168.1.3:8000");
        assert_eq!(cfg.server_id, "vm-123abc");
        assert_eq!(cfg.agent_token, "hv_agt_secret");
        assert_eq!(cfg.interval_sec, 5);
    }

    #[test]
    fn defaults_interval_to_two_seconds() {
        let raw = "SERVER_URL=http://localhost:8000\nAGENT_TOKEN=tok\n";
        let cfg = parse_config_str(raw).expect("valid config");
        assert_eq!(cfg.interval_sec, 2);
        assert_eq!(cfg.server_id, "");
    }

    #[test]
    fn rejects_missing_required_fields() {
        let raw = "SERVER_ID=vm-1\n";
        assert!(parse_config_str(raw).is_err());
    }
}
