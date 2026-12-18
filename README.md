# HyperView — AI Server Monitoring & Operations Console

**HyperView** adalah platform monitoring server dan manajemen infrastruktur berbasis web dengan **AI Operations Console**, otomasi script tanpa AI, alerting multi-channel, serta agent Linux yang ringan.

Dibangun dengan arsitektur **Single-Binary Control Plane**:
- **Control Plane (`server/`):** **Rust** (`Axum` + `Tokio` + `SQLite WAL`) yang menyematkan UI React langsung ke dalam 1 file executable (`~13 MB`, pemakaian RAM `~15 MB`).
- **Frontend (`frontend/`):** **React 19 + TypeScript + Tailwind v4 + ECharts** (bilingual **Indonesia / Inggris**, desain minimalis monokrom).
- **VM Agent (`agent/`):** **Rust** (`hyperview-agent v0.2.0-rs`, binary statis `musl` `~2 MB`, *zero dependency* di server target).

---

## Fitur Utama

- **Monitoring Fleet & Telemetri Realtime:** CPU, RAM, Swap, Disk, Load, Network Rx/Tx, Top Processes, status `systemd` services, serta **Docker Containers** (`start/restart/stop`) + **Quick Command**.
- **AI Operations Console:** Terhubung ke Cloud LLM (OpenAI-compatible, **9Router**, OpenRouter, Ollama, Custom Endpoint), mendukung *tool calling*, streaming SSE, estimasi & pelacakan token, serta **3 Mode Otonomi** (*Admin Full Control*, *Partial Access*, *Full Access*) dengan **Hard-Deny Guardrail**.
- **Observability:** **Log Explorer** (histogram 20-bucket, query `service:`/`level:`, *Live Tail*, pengelompokan pola log), **Uptime & SSL Monitor** (HTTP/TCP probe), serta **Linear Capacity Forecast**.
- **Alert Engine & Multi-Channel Notifikasi:** State machine `Pending → Firing → Resolved` dengan pengiriman ke **Telegram**, **Gmail (SMTP)**, **WhatsApp** (Fonnte / WAHA / CallMeBot / Webhook), dan **Discord Webhook**.
- **Script Automations (0 Token AI):** Jadwal berkala (*cron/interval*), pemicu Alert Rule, pemicu pola log (*Log Pattern*), incoming webhook, auto-retry, dan 14 template script siap pakai.
- **Keamanan:** Login admin (PBKDF2-SHA256 + JWT HS256) dan enkripsi kredensial rahasia menggunakan **Fernet**.

---

## Struktur Folder

```text
HyperView/
├── server/            # Control Plane Rust (Axum + SQLite + Embedded React SPA)
├── frontend/          # UI React + TypeScript + Vite
├── agent/             # Agent VM Linux berbasis Rust (v0.2.0-rs)
├── data/              # Lokasi database SQLite (hyperview.db) saat runtime
├── scripts/           # Skrip pengujian beban/error untuk VM
├── Dockerfile         # Multi-stage Docker build (UI + Agent + Server)
├── docker-compose.yml # Setup 1 perintah di server baru
└── backend/           # Legacy Python FastAPI backend (arsip/cadangan)
```

---

## Cara Menjalankan

### Opsi 1: Docker Compose *(Direkomendasikan untuk Home Server / VPS)*

Pastikan Docker & Docker Compose v2 sudah terpasang, lalu jalankan:

```bash
git clone https://github.com/rijalunns/hyperview.git
cd hyperview

# Salin template .env dan isi konfigurasi home server Anda
cp .env.example .env
# Edit .env: isi PUBLIC_HOST=<IP-LAN-HOMESERVER>, MASTER_KEY (openssl rand -hex 32), dan ADMIN_DEFAULT_PASSWORD

docker compose up -d --build
```

Buka dashboard di **`http://<IP-SERVER>:8000`**. Database SQLite otomatis tersimpan di folder `./data/hyperview.db`.

---

### Opsi 2: Build & Jalankan Langsung (Native Binary)

#### Prasyarat
- **Node.js 20+** & `npm` (untuk build UI React sekali)
- **Rust (`rustup` + `cargo`)** *(di Windows gunakan toolchain GNU + MinGW/WinLibs; di Linux cukup `build-essential`)*

#### A. Di Windows (PowerShell)
1. Cross-compile binary agent Linux (opsional, untuk disajikan ke VM target):
   ```powershell
   cd agent
   .\build-linux.ps1
   cd ..
   ```
2. Build Frontend + Control Plane Rust:
   ```powershell
   cd server
   .\build-server.ps1
   cd ..
   ```
3. Jalankan server:
   ```powershell
   .\server\target\release\hyperview-server.exe
   ```

#### B. Di Linux
```bash
# 1. Build UI React
cd frontend && npm ci && npm run build && cd ..

# 2. Build binary Agent Linux (opsional, untuk di-serve ke VM)
cd agent && cargo build --release --features tls
mkdir -p dist && cp target/release/hyperview-agent "dist/hyperview-agent-linux-$(uname -m)" && cd ..

# 3. Build & jalankan Control Plane
cd server && cargo build --release && cd ..
./server/target/release/hyperview-server
```

Akses aplikasi langsung di **`http://localhost:8000`** (atau `http://<IP-SERVER>:8000`). **UI dashboard dan API sudah menyatu di port `8000`**—cukup buka port `8000` ini saja.

---

### Opsi 3: Mode Development Frontend *(Opsional — hanya saat edit kode React)*
Jika sedang mengubah kode React di `frontend/` dan ingin *Hot Module Replacement (HMR)*, jalankan dua terminal berikut (untuk pemakaian biasa cukup **Opsi 1** atau **Opsi 2** di port `8000`):

```bash
# Terminal 1: Jalankan Control Plane Rust di :8000
./server/target/release/hyperview-server

# Terminal 2: Jalankan Vite Dev Server di :5173 (khusus live reload saat coding)
cd frontend && npm install && npm run dev -- --host 0.0.0.0 --port 5173
```

---

## Login Default & Environment Variables

- **Username:** `admin`
- **Password awal:** `hyperview` *(segera ganti di menu **Settings → General & Security**)*

Variabel environment opsional (bisa diatur di `.env` atau `docker-compose.yml`):

| Variabel | Default | Keterangan |
|---|---|---|
| `HOST` | `0.0.0.0` | Alamat bind server |
| `PORT` | `8000` | Port HTTP dashboard & API internal |
| `HYPERVIEW_PORT` | `8000` | Port yang diekspos Docker Compose ke host |
| `PUBLIC_HOST` | *(kosong)* | IP LAN / domain home server untuk skrip installer agent |
| `PUBLIC_PORT` | `8000` | Port publik untuk skrip installer agent |
| `TZ` | `Asia/Jakarta` | Zona waktu container & laporan |
| `DB_PATH` | `./data/hyperview.db` | Lokasi file SQLite |
| `MASTER_KEY` | `hyperview-dev-master-key-change-in-prod` | Kunci enkripsi Fernet & JWT (**wajib diganti di production**) |
| `ADMIN_DEFAULT_PASSWORD` | `hyperview` | Password awal saat database baru dibuat |

---

## Memasang Agent di VM / Server Target (Linux)

1. Login ke dashboard HyperView (`http://<IP-HOST>:8000`).
2. Buka menu **Servers → Add Server**, masukkan nama VM, environment, dan provider.
3. Salin dan jalankan perintah *one-liner* yang muncul di VM Linux target (Ubuntu / Debian / Rocky / Proxmox / VirtualBox):

```bash
curl -sSL http://<HOST_IP>:8000/api/agent/install.sh | sudo bash -s -- --server http://<HOST_IP>:8000 --name vbox-ubuntu-01 --env lab --provider virtualbox
```

Installer akan otomatis mengunduh binary statis Rust (`x86_64`), mendaftarkan VM, menyimpan konfigurasi ke `/etc/hyperview/agent.conf`, dan mengaktifkan service `systemd` (`hyperview-agent`).
