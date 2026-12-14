use regex::Regex;
use std::sync::OnceLock;

static HARD_DENY: OnceLock<Vec<Regex>> = OnceLock::new();

fn deny_patterns() -> &'static [Regex] {
    HARD_DENY.get_or_init(|| {
        [
            r"(?i)\brm\s+(-[a-z]*[rf][a-z]*\s+)*(/|/\*|~/\*|\$HOME/\*)(?:\s|$)",
            r"(?i)\bmkfs(\.\w+)?\b",
            r"(?i)\bdd\b[^\n]*\bof=/dev/",
            r"(?i)\biptables\s+(-F|--flush)\b",
            r"(?i)\b(userdel|passwd\s+root|chpasswd)\b",
            r"(?i)\bsystemctl\s+(stop|disable|mask)\s+hyperview-agent\b",
            r"(?i)\b(shutdown|poweroff|halt)\b",
        ]
        .into_iter()
        .map(|pat| Regex::new(pat).expect("valid hard deny regex"))
        .collect()
    })
}

/// Returns true when the command matches any destructive local guardrail pattern.
pub fn is_command_blocked(cmd: &str) -> bool {
    deny_patterns().iter().any(|re| re.is_match(cmd))
}

#[cfg(test)]
mod tests {
    use super::is_command_blocked;

    #[test]
    fn blocks_destructive_commands() {
        assert!(is_command_blocked("rm -rf /"));
        assert!(is_command_blocked("rm -rf /*"));
        assert!(is_command_blocked("mkfs.ext4 /dev/sda1"));
        assert!(is_command_blocked("dd if=/dev/zero of=/dev/sda bs=1M"));
        assert!(is_command_blocked("iptables -F"));
        assert!(is_command_blocked("userdel ubuntu"));
        assert!(is_command_blocked("passwd root"));
        assert!(is_command_blocked("systemctl stop hyperview-agent"));
        assert!(is_command_blocked("sudo shutdown -h now"));
        assert!(is_command_blocked("poweroff"));
    }

    #[test]
    fn allows_safe_operations_commands() {
        assert!(!is_command_blocked("uptime"));
        assert!(!is_command_blocked("df -h"));
        assert!(!is_command_blocked("systemctl restart nginx"));
        assert!(!is_command_blocked("rm -rf /tmp/test"));
        assert!(!is_command_blocked("journalctl -u docker -n 50"));
    }
}
