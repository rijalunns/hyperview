import re
from typing import Literal

AutonomyMode = Literal["manual", "supervised", "autonomous"]
RiskLevel = Literal["read", "low", "medium", "high"]
PolicyDecision = Literal["ALLOW", "REQUIRE_APPROVAL", "DENY"]

HARD_DENY_PATTERNS: list[tuple[re.Pattern[str], dict[str, str]]] = [
    (
        re.compile(r"\brm\s+(-[a-z]*[rf][a-z]*\s+)*(\/|\/\*|~\/\*|\$HOME\/\*)", re.I),
        {"id": "Penghapusan root/sistem (rm -rf)", "en": "Root/system deletion (rm -rf)"},
    ),
    (
        re.compile(r"\bmkfs(\.\w+)?\b", re.I),
        {"id": "Format filesystem (mkfs)", "en": "Filesystem format (mkfs)"},
    ),
    (
        re.compile(r"\bdd\b[^\n]*\bof=\/dev\/", re.I),
        {"id": "Penulisan langsung ke block device (dd)", "en": "Direct block device write (dd)"},
    ),
    (
        re.compile(r"\biptables\s+(-F|--flush)\b", re.I),
        {"id": "Flush seluruh aturan firewall (iptables -F)", "en": "Flush all firewall rules (iptables -F)"},
    ),
    (
        re.compile(r"\b(userdel|passwd\s+root|chpasswd)\b", re.I),
        {"id": "Perubahan kredensial / hapus user sistem", "en": "System account / password modification"},
    ),
    (
        re.compile(r"\bsystemctl\s+(stop|disable|mask)\s+hyperview-agent\b", re.I),
        {"id": "Mematikan hyperview-agent sendiri", "en": "Stopping hyperview-agent itself"},
    ),
    (
        re.compile(r"\b(shutdown|poweroff|halt)\b", re.I),
        {"id": "Mematikan host (shutdown/poweroff)", "en": "Host poweroff / shutdown"},
    ),
    (
        re.compile(r"\b(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b", re.I),
        {"id": "Download & eksekusi skrip langsung (curl | sh)", "en": "Remote download & pipe to shell (curl | sh)"},
    ),
]


def get_effective_mode(server_mode_override: str | None, server_env: str, policy: dict) -> tuple[str, str]:
    if server_mode_override:
        return server_mode_override, "server"
    env_modes = policy.get("envModes") or {}
    if env_modes.get(server_env):
        return env_modes[server_env], "env"
    return policy.get("globalMode", "supervised"), "global"


def match_hard_deny(command: str | None) -> dict[str, str] | None:
    if not command:
        return None
    for pat, label in HARD_DENY_PATTERNS:
        if pat.search(command):
            return label
    return None


def evaluate_policy(
    *,
    server_name: str,
    server_env: str,
    server_mode_override: str | None,
    risk: str,
    command: str | None,
    policy: dict,
) -> dict:
    effective_mode, mode_source = get_effective_mode(server_mode_override, server_env, policy)

    if policy.get("killSwitch"):
        return {
            "decision": "DENY",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": "Kill Switch global sedang aktif. Semua eksekusi aksi AI dihentikan sementara.",
                "en": "Global Kill Switch is active. All AI action execution is temporarily halted.",
            },
        }

    denied = match_hard_deny(command)
    if denied:
        return {
            "decision": "DENY",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": f"Diblokir oleh Hard-Deny Guardrail ({denied['id']}) — tetap ditolak di semua mode termasuk Full Access.",
                "en": f"Blocked by Hard-Deny Guardrail ({denied['en']}) — rejected in all modes including Full Access.",
            },
        }

    if risk == "read":
        return {
            "decision": "ALLOW",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": "Operasi read-only selalu diizinkan.",
                "en": "Read-only operations are always allowed.",
            },
        }

    if effective_mode == "manual":
        return {
            "decision": "REQUIRE_APPROVAL",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": f"Server {server_name} berada di mode Manual (Admin Full Control). Persetujuan admin wajib.",
                "en": f"Server {server_name} is in Manual (Admin Full Control) mode. Admin approval required.",
            },
        }

    if effective_mode == "autonomous":
        return {
            "decision": "ALLOW",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": f"Server {server_name} berada di mode Full Access. Dieksekusi otomatis dalam batas guardrail.",
                "en": f"Server {server_name} is in Full Access mode. Executed automatically within guardrails.",
            },
        }

    matrix = policy.get("supervisedMatrix") or {}
    rule = matrix.get(risk, "approval")
    if rule == "auto":
        return {
            "decision": "ALLOW",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": f'Mode Sebagian mengizinkan aksi risiko "{risk}" secara otomatis.',
                "en": f'Supervised mode allows "{risk}" risk actions automatically.',
            },
        }
    if rule == "deny":
        return {
            "decision": "DENY",
            "effectiveMode": effective_mode,
            "modeSource": mode_source,
            "reason": {
                "id": f'Matriks Mode Sebagian melarang aksi risiko "{risk}".',
                "en": f'Supervised mode matrix denies "{risk}" risk actions.',
            },
        }
    return {
        "decision": "REQUIRE_APPROVAL",
        "effectiveMode": effective_mode,
        "modeSource": mode_source,
        "reason": {
            "id": f'Mode Sebagian mewajibkan persetujuan admin untuk aksi risiko "{risk}" di {server_name}.',
            "en": f'Supervised mode requires admin approval for "{risk}" risk actions on {server_name}.',
        },
    }
