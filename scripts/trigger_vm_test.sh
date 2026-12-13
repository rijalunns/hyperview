#!/usr/bin/env bash
# HyperView VM Stress & Incident Trigger Script
# Jalankan di dalam VM VirtualBox (Ubuntu/Debian/Rocky) untuk menguji alert,
# Log Explorer, grafik real-time, Telegram, dan AI Console HyperView.

set -euo pipefail

CMD="${1:-help}"
ARG1="${2:-}"
ARG2="${3:-}"
PID_FILE="/tmp/hyperview_trigger.pids"

cleanup() {
  if [[ -f "$PID_FILE" ]]; then
    while read -r pid; do
      kill -9 "$pid" 2>/dev/null || true
    done < "$PID_FILE"
    rm -f "$PID_FILE"
  fi
  pkill -f "hyperview_cpu_burn" 2>/dev/null || true
  pkill -f "hyperview_ram_burn" 2>/dev/null || true
  echo "[HyperView] Semua beban simulasi dihentikan."
}

trigger_cpu() {
  local secs="${1:-45}"
  local cores
  cores=$(nproc 2>/dev/null || echo 2)
  echo "[HyperView] Memicu beban CPU 100% di $cores core selama ${secs}s..."
  : > "$PID_FILE"
  for _ in $(seq 1 "$cores"); do
    python3 -c '
import time, sys
# hyperview_cpu_burn
end = time.time() + int(sys.argv[1])
while time.time() < end:
    _ = 12345 * 67890
' "$secs" &
    echo $! >> "$PID_FILE"
  done
  echo "[HyperView] CPU spike aktif (PIDs di $PID_FILE). Pantau grafik di dashboard!"
  wait || true
  rm -f "$PID_FILE"
  echo "[HyperView] Simulasi CPU selesai."
}

trigger_ram() {
  local secs="${1:-45}"
  echo "[HyperView] Memicu konsumsi RAM (~88% MemTotal) selama ${secs}s..."
  python3 -c '
import time, sys
# hyperview_ram_burn
mem_kb = 0
with open("/proc/meminfo") as f:
    for line in f:
        if line.startswith("MemAvailable:"):
            mem_kb = int(line.split()[1])
            break
target_mb = max(128, int((mem_kb * 0.80) / 1024))
print(f"[HyperView] Mengalokasikan {target_mb} MB RAM...")
buf = bytearray(target_mb * 1024 * 1024)
for i in range(0, len(buf), 4096):
    buf[i] = 1
time.sleep(int(sys.argv[1]))
' "$secs" &
  echo $! > "$PID_FILE"
  wait || true
  rm -f "$PID_FILE"
  echo "[HyperView] Simulasi RAM selesai."
}

trigger_logs() {
  local count="${1:-10}"
  echo "[HyperView] Mengirim $count log error/warning ke journald..."
  for i in $(seq 1 "$count"); do
    logger -t php-fpm -p user.err "[ERROR] [pool www] server reached pm.max_children setting (50), request #$i"
    logger -t nginx -p user.warning "[WARNING] upstream timed out (110: Connection timed out) while reading response header"
    logger -t sshd -p auth.warning "Failed password for invalid user admin from 45.142.120.$((10 + i)) port $((41000 + i)) ssh2"
  done
  echo "[HyperView] Log terkirim ke journald. Agent akan mengirimnya ke Log Explorer dalam ±5 detik."
}

trigger_service_down() {
  local svc="${1:-nginx}"
  echo "[HyperView] Menghentikan layanan $svc untuk simulasi service down..."
  sudo systemctl stop "$svc"
  logger -t "$svc" -p user.err "[CRITICAL] Service $svc stopped unexpectedly during trigger test"
  echo "[HyperView] $svc dihentikan. Coba perintahkan AI Console untuk memperbaikinya!"
}

trigger_all() {
  local secs="${1:-45}"
  trigger_logs 8
  trigger_ram "$secs" &
  local ram_pid=$!
  trigger_cpu "$secs"
  wait "$ram_pid" 2>/dev/null || true
}

case "$CMD" in
  cpu) trigger_cpu "${ARG1:-45}" ;;
  ram) trigger_ram "${ARG1:-45}" ;;
  logs) trigger_logs "${ARG1:-10}" ;;
  service-down) trigger_service_down "${ARG1:-nginx}" ;;
  all) trigger_all "${ARG1:-45}" ;;
  cleanup) cleanup ;;
  *)
    cat <<EOF
HyperView VM Trigger Script
Penggunaan:
  bash trigger_vm_test.sh cpu [detik]           # Naikkan CPU ~100% (default 45 detik)
  bash trigger_vm_test.sh ram [detik]           # Naikkan RAM ~88% (default 45 detik)
  bash trigger_vm_test.sh logs [jumlah]         # Suntik log error/warning ke journald
  bash trigger_vm_test.sh service-down [nama]   # Stop layanan (default: nginx)
  bash trigger_vm_test.sh all [detik]           # Jalankan CPU + RAM + Logs bersamaan
  bash trigger_vm_test.sh cleanup               # Hentikan semua proses trigger
EOF
    ;;
esac
