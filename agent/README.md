# HyperView Rust Agent (`hyperview-agent` v0.2.0-rs)

Zero-dependency Linux monitoring and command execution agent written in Rust for HyperView.

## Features
- **Single Static Binary (`musl`):** Runs on Ubuntu, Debian, Alpine, Rocky, Proxmox, or VirtualBox VMs with zero runtime dependencies (no Python required).
- **Direct `/proc` & `statvfs` Telemetry:** Reads CPU delta (`/proc/stat`), RAM/Swap (`/proc/meminfo`), Network Mbps (`/proc/net/dev`), Load (`/proc/loadavg`), Uptime (`/proc/uptime`), and root disk usage natively.
- **Service, Process, Docker & Journal Collection:** Reports watched `systemd` services, top 10 CPU processes, Docker container stats (when Docker is installed), and deduplicated `journalctl` log lines every 2 seconds.
- **Built-in Enroll Subcommand:** `hyperview-agent enroll --server ...` registers with the HyperView control plane and writes `/etc/hyperview/agent.conf` (`0600`).
- **Local Guardrail (`HARD_DENY`):** Blocks destructive commands (`rm -rf /`, `mkfs`, `dd of=/dev/`, `iptables -F`, `userdel`/`passwd root`, stopping `hyperview-agent`, `shutdown`/`poweroff`/`halt`) directly on the VM before invoking `bash -c`.
- **Instant Offline Reporting:** Handles `SIGTERM` / `SIGINT` cleanly and notifies `/api/agent/offline` on shutdown.

## Native Linux Build
```bash
cargo build --release
# Optional HTTPS/TLS support when building natively on Linux:
cargo build --release --features tls
```

## Windows Cross-Compile to Linux `x86_64-unknown-linux-musl`
Uses Rust's bundled `rust-lld.exe` and `x86_64-unknown-linux-musl` self-contained CRT/musl libraries (no Zig, WSL, or Docker required):
```powershell
.\build-linux.ps1
```
Output binary is placed at `dist/hyperview-agent-linux-x86_64`, which the HyperView backend serves at `/api/agent/binary/x86_64`.
