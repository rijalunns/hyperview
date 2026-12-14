"""Zero-dependency Linux agent & 1-line systemd installer for HyperView."""

AGENT_PY_SOURCE = r'''#!/usr/bin/env python3
import json
import os
import re
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

CONF_PATH = "/etc/hyperview/agent.conf"
HARD_DENY = [
    re.compile(r"\brm\s+(-[a-z]*[rf][a-z]*\s+)*(\/|\/\*|~\/\*|\$HOME\/\*)", re.I),
    re.compile(r"\bmkfs(\.\w+)?\b", re.I),
    re.compile(r"\bdd\b[^\n]*\bof=\/dev\/", re.I),
    re.compile(r"\biptables\s+(-F|--flush)\b", re.I),
    re.compile(r"\b(userdel|passwd\s+root|chpasswd)\b", re.I),
    re.compile(r"\bsystemctl\s+(stop|disable|mask)\s+hyperview-agent\b", re.I),
    re.compile(r"\b(shutdown|poweroff|halt)\b", re.I),
]

WATCH_SERVICES = [
    "ssh", "sshd", "nginx", "apache2", "mysql", "mariadb",
    "docker", "redis-server", "postgresql",
    "php8.1-fpm", "php8.2-fpm", "php8.3-fpm", "ufw", "hyperview-agent",
]


def load_conf():
    cfg = {}
    if os.path.exists(CONF_PATH):
        with open(CONF_PATH, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if "=" in line and not line.startswith("#"):
                    k, v = line.split("=", 1)
                    cfg[k.strip()] = v.strip()
    return cfg


def http_json(url, method="GET", data=None, token=None, timeout=10):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["X-Agent-Token"] = token
    body = json.dumps(data).encode("utf-8") if data is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def read_cpu_times():
    with open("/proc/stat", "r", encoding="utf-8") as f:
        parts = f.readline().split()[1:]
    vals = [int(x) for x in parts]
    idle = vals[3] + (vals[4] if len(vals) > 4 else 0)
    total = sum(vals)
    return idle, total


def read_net_bytes():
    rx = tx = 0
    with open("/proc/net/dev", "r", encoding="utf-8") as f:
        for line in f.readlines()[2:]:
            if ":" not in line:
                continue
            iface, rest = line.split(":", 1)
            if iface.strip() == "lo":
                continue
            cols = rest.split()
            if len(cols) >= 9:
                rx += int(cols[0])
                tx += int(cols[8])
    return rx, tx


def read_mem():
    info = {}
    with open("/proc/meminfo", "r", encoding="utf-8") as f:
        for line in f:
            k, v = line.split(":", 1)
            info[k.strip()] = int(v.strip().split()[0])
    mem_total = info.get("MemTotal", 1)
    mem_avail = info.get("MemAvailable", info.get("MemFree", 0))
    ram_pct = round(((mem_total - mem_avail) / max(1, mem_total)) * 100, 1)
    swap_total = info.get("SwapTotal", 0)
    swap_free = info.get("SwapFree", 0)
    swap_pct = round(((swap_total - swap_free) / swap_total) * 100, 1) if swap_total > 0 else 0.0
    ram_gb = max(1, round(mem_total / (1024 * 1024)))
    return ram_pct, swap_pct, ram_gb


def read_disk():
    st = os.statvfs("/")
    total = st.f_blocks * st.f_frsize
    avail = st.f_bavail * st.f_frsize
    used = total - avail
    pct = round((used / max(1, total)) * 100, 1)
    gb = max(1, round(total / (1024 ** 3)))
    return pct, gb


def read_os_name():
    if os.path.exists("/etc/os-release"):
        with open("/etc/os-release", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("PRETTY_NAME="):
                    return line.split("=", 1)[1].strip().strip('"')
    return "Linux"


def read_ip():
    try:
        out = subprocess.check_output(["hostname", "-I"], text=True, timeout=2).strip()
        if out:
            return out.split()[0]
    except Exception:
        pass
    return "127.0.0.1"


def read_processes():
    procs = []
    try:
        out = subprocess.check_output(
            ["ps", "-eo", "pid,user,%cpu,%mem,args", "--sort=-%cpu"],
            text=True,
            timeout=3,
        )
        for line in out.splitlines()[1:11]:
            parts = line.split(None, 4)
            if len(parts) == 5:
                procs.append({
                    "pid": int(parts[0]),
                    "user": parts[1],
                    "cpu": float(parts[2]),
                    "mem": float(parts[3]),
                    "command": parts[4][:160],
                })
    except Exception:
        pass
    return procs


def read_services():
    svcs = []
    for name in WATCH_SERVICES:
        try:
            r = subprocess.run(
                ["systemctl", "is-active", name],
                capture_output=True,
                text=True,
                timeout=2,
            )
            st = r.stdout.strip()
            if st in ("active", "activating"):
                svcs.append({"name": name, "status": "running"})
            elif st in ("inactive", "failed") and name != "hyperview-agent":
                # Include only if unit actually exists
                chk = subprocess.run(
                    ["systemctl", "cat", name],
                    capture_output=True,
                    timeout=2,
                )
                if chk.returncode == 0:
                    svcs.append({"name": name, "status": "failed" if st == "failed" else "stopped"})
        except Exception:
            pass
    return svcs


def read_containers():
    containers = []
    try:
        out = subprocess.check_output(
            ["docker", "ps", "-a", "--format", "{{.ID}}||{{.Names}}||{{.Image}}||{{.State}}||{{.Status}}"],
            text=True,
            timeout=3,
        )
    except Exception:
        return containers

    stats_map = {}
    try:
        st_out = subprocess.check_output(
            ["docker", "stats", "--no-stream", "--format", "{{.Name}}||{{.CPUPerc}}||{{.MemPerc}}||{{.MemUsage}}"],
            text=True,
            timeout=4,
        )
        for ln in st_out.splitlines():
            p = ln.strip().split("||")
            if len(p) >= 4:
                stats_map[p[0]] = {"cpu": p[1], "mem": p[2], "memUsage": p[3]}
    except Exception:
        pass

    for ln in out.splitlines():
        parts = ln.strip().split("||")
        if len(parts) < 5:
            continue
        cid, cname, image, state, status = parts[:5]
        st = stats_map.get(cname, {})
        containers.append({
            "id": cid[:12],
            "name": cname,
            "image": image,
            "state": state,
            "status": status,
            "cpu": st.get("cpu", "0.00%"),
            "mem": st.get("mem", "0.00%"),
            "memUsage": st.get("memUsage", "—"),
        })
    return containers[:30]


def read_logs(seen_lines):
    new_logs = []
    try:
        out = subprocess.check_output(
            ["journalctl", "-n", "12", "--no-pager", "-o", "short-iso"],
            text=True,
            timeout=3,
        )
        for line in out.splitlines():
            line = line.strip()
            if not line or line in seen_lines:
                continue
            seen_lines.add(line)
            low = line.lower()
            lvl = "error" if ("error" in low or "failed" in low or "crit" in low) else ("warn" if "warn" in low else "info")
            svc = "systemd"
            m = re.search(r"\s([a-zA-Z0-9_.-]+)(?:\[\d+\])?:", line)
            if m:
                svc = m.group(1)[:48]
            new_logs.append({"service": svc, "level": lvl, "message": line[:500]})
        if len(seen_lines) > 300:
            seen_lines.clear()
    except Exception:
        pass
    return new_logs


def main():
    cfg = load_conf()
    server_url = cfg.get("SERVER_URL", "").rstrip("/")
    token = cfg.get("AGENT_TOKEN", "")
    server_id = cfg.get("SERVER_ID", "")
    if not server_url or not token:
        print("Missing SERVER_URL or AGENT_TOKEN in", CONF_PATH, file=sys.stderr)
        sys.exit(1)

    os_name = read_os_name()
    ip_addr = read_ip()
    cpu_cores = os.cpu_count() or 1
    seen_logs = set()
    prev_idle, prev_total = read_cpu_times()
    prev_rx, prev_tx = read_net_bytes()
    prev_ts = time.monotonic()

    def handle_shutdown(_signum, _frame):
        try:
            http_json(f"{server_url}/api/agent/offline", method="POST", data={}, token=token, timeout=3)
        except Exception:
            pass
        sys.exit(0)

    signal.signal(signal.SIGTERM, handle_shutdown)
    signal.signal(signal.SIGINT, handle_shutdown)

    while True:
        time.sleep(2)
        now_ts = time.monotonic()
        dt = max(0.5, now_ts - prev_ts)

        idle, total = read_cpu_times()
        d_total = max(1, total - prev_total)
        d_idle = max(0, idle - prev_idle)
        cpu_pct = round((1.0 - d_idle / d_total) * 100.0, 1)
        prev_idle, prev_total = idle, total

        rx, tx = read_net_bytes()
        net_in = round(((max(0, rx - prev_rx) * 8) / dt) / 1_000_000, 2)
        net_out = round(((max(0, tx - prev_tx) * 8) / dt) / 1_000_000, 2)
        prev_rx, prev_tx, prev_ts = rx, tx, now_ts

        ram_pct, swap_pct, ram_gb = read_mem()
        disk_pct, disk_gb = read_disk()
        with open("/proc/loadavg", "r", encoding="utf-8") as f:
            load1 = float(f.read().split()[0])
        with open("/proc/uptime", "r", encoding="utf-8") as f:
            uptime_sec = int(float(f.read().split()[0]))

        payload = {
            "serverId": server_id,
            "hostname": socket.gethostname(),
            "ip": ip_addr,
            "os": os_name,
            "cpuCores": cpu_cores,
            "ramTotalGb": ram_gb,
            "diskTotalGb": disk_gb,
            "uptimeSec": uptime_sec,
            "metrics": {
                "cpu": cpu_pct,
                "ram": ram_pct,
                "disk": disk_pct,
                "swap": swap_pct,
                "load1": round(load1, 2),
                "netIn": net_in,
                "netOut": net_out,
            },
            "services": read_services(),
            "processes": read_processes(),
            "containers": read_containers(),
            "logs": read_logs(seen_logs),
        }

        try:
            http_json(f"{server_url}/api/agent/heartbeat", method="POST", data=payload, token=token)
        except Exception as e:
            print("Heartbeat error:", e, file=sys.stderr)

        try:
            res = http_json(f"{server_url}/api/agent/tasks", method="GET", token=token)
            for task in res.get("tasks", []):
                job_id = task["jobId"]
                cmd = task["command"]
                blocked = any(p.search(cmd) for p in HARD_DENY)
                if blocked:
                    http_json(
                        f"{server_url}/api/agent/tasks/{job_id}/result",
                        method="POST",
                        data={"exitCode": 126, "stdout": "", "stderr": "Blocked by local agent guardrail"},
                        token=token,
                    )
                    continue
                try:
                    proc = subprocess.run(
                        ["bash", "-c", cmd],
                        capture_output=True,
                        text=True,
                        timeout=180,
                    )
                    http_json(
                        f"{server_url}/api/agent/tasks/{job_id}/result",
                        method="POST",
                        data={
                            "exitCode": proc.returncode,
                            "stdout": proc.stdout[-4000:],
                            "stderr": proc.stderr[-4000:],
                        },
                        token=token,
                        timeout=15,
                    )
                except Exception as ex:
                    http_json(
                        f"{server_url}/api/agent/tasks/{job_id}/result",
                        method="POST",
                        data={"exitCode": 1, "stdout": "", "stderr": str(ex)},
                        token=token,
                    )
        except Exception:
            pass


if __name__ == "__main__":
    main()
'''


def render_install_sh() -> str:
    script = r'''#!/usr/bin/env bash
set -euo pipefail

SERVER_URL=""
NAME="$(hostname)"
ENV="lab"
PROVIDER="virtualbox"
AGENT_MODE="rust"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --server) SERVER_URL="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --env) ENV="$2"; shift 2 ;;
    --provider) PROVIDER="$2"; shift 2 ;;
    --agent) AGENT_MODE="$2"; shift 2 ;;
    *) shift ;;
  esac
done

if [[ -z "$SERVER_URL" ]]; then
  echo "Usage: install.sh --server http://<HOST_IP>:8000 [--name vm-name] [--env lab] [--provider virtualbox] [--agent rust|python]"
  exit 1
fi

SERVER_URL="${SERVER_URL%/}"
echo "[HyperView] Installing agent ($AGENT_MODE) on $NAME -> $SERVER_URL"

# Stop existing service so upgrading binary does not hit Text file busy
systemctl stop hyperview-agent 2>/dev/null || true

mkdir -p /opt/hyperview-agent /etc/hyperview

RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  x86_64|amd64) ARCH="x86_64" ;;
  aarch64|arm64) ARCH="aarch64" ;;
  *) ARCH="$RAW_ARCH" ;;
esac

INSTALLED_KIND=""

if [[ "$AGENT_MODE" == "rust" ]]; then
  BIN_TMP="/opt/hyperview-agent/hyperview-agent.tmp"
  BIN_PATH="/opt/hyperview-agent/hyperview-agent"

  if curl -fsSL "$SERVER_URL/api/agent/binary/$ARCH" -o "$BIN_TMP" 2>/dev/null; then
    mv "$BIN_TMP" "$BIN_PATH"
    chmod +x "$BIN_PATH"
    INSTALLED_KIND="rust"
    echo "[HyperView] Downloaded prebuilt Rust binary ($ARCH)"
  else
    rm -f "$BIN_TMP"
    if command -v cargo >/dev/null 2>&1; then
      echo "[HyperView] Prebuilt binary for $ARCH unavailable; building from Rust source..."
      SRC_DIR="/tmp/hyperview-agent-src"
      rm -rf "$SRC_DIR"
      mkdir -p "$SRC_DIR"
      curl -fsSL "$SERVER_URL/api/agent/agent-rs.tar.gz" | tar -xz -C "$SRC_DIR"
      (cd "$SRC_DIR" && cargo build --release)
      cp "$SRC_DIR/target/release/hyperview-agent" "$BIN_PATH"
      chmod +x "$BIN_PATH"
      rm -rf "$SRC_DIR"
      INSTALLED_KIND="rust"
    else
      echo "[HyperView] Prebuilt Rust binary for $ARCH not found and cargo is not installed; falling back to Python agent."
    fi
  fi
fi

if [[ "$INSTALLED_KIND" == "rust" ]]; then
  SERVER_ID=$(/opt/hyperview-agent/hyperview-agent enroll \
    --server "$SERVER_URL" \
    --name "$NAME" \
    --env "$ENV" \
    --provider "$PROVIDER" \
    --conf /etc/hyperview/agent.conf)
  EXEC_START="/opt/hyperview-agent/hyperview-agent --conf /etc/hyperview/agent.conf"
else
  curl -fsSL "$SERVER_URL/api/agent/agent.py" -o /opt/hyperview-agent/agent.py
  chmod +x /opt/hyperview-agent/agent.py

  OS_NAME=$(grep -E '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"' || echo "Linux")
  IP_ADDR=$(hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")
  CORES=$(nproc 2>/dev/null || echo 2)

  ENROLL_JSON=$(python3 -c 'import json,sys; print(json.dumps({"name":sys.argv[1],"hostname":sys.argv[2],"ip":sys.argv[3],"os":sys.argv[4],"env":sys.argv[5],"provider":sys.argv[6],"cpuCores":int(sys.argv[7]),"agentVersion":"0.1.0-py"}))' "$NAME" "$(hostname)" "$IP_ADDR" "$OS_NAME" "$ENV" "$PROVIDER" "$CORES")

  RESP=$(curl -fsSL -X POST "$SERVER_URL/api/agent/enroll" -H "Content-Type: application/json" -d "$ENROLL_JSON")
  SERVER_ID=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["serverId"])' "$RESP")
  AGENT_TOKEN=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1])["agentToken"])' "$RESP")

  cat > /etc/hyperview/agent.conf <<EOF
SERVER_URL=$SERVER_URL
SERVER_ID=$SERVER_ID
AGENT_TOKEN=$AGENT_TOKEN
EOF
  chmod 600 /etc/hyperview/agent.conf
  EXEC_START="/usr/bin/python3 /opt/hyperview-agent/agent.py"
  INSTALLED_KIND="python"
fi

cat > /etc/systemd/system/hyperview-agent.service <<EOF
[Unit]
Description=HyperView Monitoring & Ops Agent ($INSTALLED_KIND)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=$EXEC_START
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now hyperview-agent
echo "[HyperView] Agent ($INSTALLED_KIND) enrolled as $SERVER_ID and running!"
sleep 1
ps -C hyperview-agent -o pid,rss,comm 2>/dev/null || systemctl status hyperview-agent --no-pager -l | head -n 12
'''
    return script.replace("\r\n", "\n")
