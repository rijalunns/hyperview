import type {
  AIProvider,
  AlertRule,
  Approval,
  AuditEntry,
  Incident,
  Job,
  NotificationChannel,
  PolicySettings,
  Recipe,
  Report,
  Server,
} from '@/types'

const MIN = 60_000
const now = Date.now()
export const ago = (minutes: number) => new Date(now - minutes * MIN).toISOString()

// ---------------------------------------------------------------------------
// Servers
// ---------------------------------------------------------------------------
export const servers: Server[] = [
  {
    id: 'srv-01',
    name: 'web-prod-01',
    hostname: 'web-prod-01.home.lan',
    ip: '192.168.1.21',
    os: 'Ubuntu 24.04 LTS',
    provider: 'proxmox',
    env: 'production',
    status: 'online',
    location: 'Home Lab · Proxmox pve-01',
    agentVersion: '0.1.0',
    uptimeSec: 86400 * 23 + 3600 * 4,
    cpuCores: 4,
    ramTotalGb: 8,
    diskTotalGb: 80,
    metrics: { cpu: 34, ram: 61, disk: 47, swap: 3, load1: 1.12, netIn: 12.4, netOut: 28.9 },
    tags: ['nginx', 'php', 'web'],
    lastSeen: ago(0.2),
    modeOverride: null,
    services: [
      { name: 'nginx', status: 'running', port: 443 },
      { name: 'php8.3-fpm', status: 'running' },
      { name: 'redis-server', status: 'running', port: 6379 },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
  {
    id: 'srv-02',
    name: 'db-prod-01',
    hostname: 'db-prod-01.home.lan',
    ip: '192.168.1.22',
    os: 'Ubuntu 22.04 LTS',
    provider: 'proxmox',
    env: 'production',
    status: 'warning',
    location: 'Home Lab · Proxmox pve-01',
    agentVersion: '0.1.0',
    uptimeSec: 86400 * 41 + 3600 * 9,
    cpuCores: 4,
    ramTotalGb: 16,
    diskTotalGb: 200,
    metrics: { cpu: 41, ram: 88, disk: 72, swap: 18, load1: 2.4, netIn: 6.2, netOut: 9.8 },
    tags: ['mysql', 'database'],
    lastSeen: ago(0.1),
    modeOverride: 'manual',
    services: [
      { name: 'mysql', status: 'running', port: 3306 },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
  {
    id: 'srv-03',
    name: 'cbt-server',
    hostname: 'cbt.home.lan',
    ip: '192.168.1.30',
    os: 'Debian 12',
    provider: 'proxmox',
    env: 'production',
    status: 'critical',
    location: 'Home Lab · Proxmox pve-02',
    agentVersion: '0.1.0',
    uptimeSec: 86400 * 6 + 3600 * 2,
    cpuCores: 2,
    ramTotalGb: 4,
    diskTotalGb: 60,
    metrics: { cpu: 97, ram: 93, disk: 58, swap: 52, load1: 6.8, netIn: 44.1, netOut: 61.5 },
    tags: ['php', 'cbt', 'exam'],
    lastSeen: ago(0.3),
    modeOverride: null,
    services: [
      { name: 'apache2', status: 'running', port: 80 },
      { name: 'php8.2-fpm', status: 'running' },
      { name: 'mariadb', status: 'running', port: 3306 },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
  {
    id: 'srv-04',
    name: 'vps-sg-01',
    hostname: 'vps-sg-01.example.net',
    ip: '159.89.10.44',
    os: 'Ubuntu 24.04 LTS',
    provider: 'vps',
    env: 'production',
    status: 'online',
    location: 'Singapore · DigitalOcean',
    agentVersion: '0.1.0',
    uptimeSec: 86400 * 88,
    cpuCores: 2,
    ramTotalGb: 4,
    diskTotalGb: 80,
    metrics: { cpu: 18, ram: 52, disk: 39, swap: 0, load1: 0.42, netIn: 3.1, netOut: 7.7 },
    tags: ['docker', 'api'],
    lastSeen: ago(0.2),
    modeOverride: null,
    services: [
      { name: 'docker', status: 'running' },
      { name: 'caddy', status: 'running', port: 443 },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
  {
    id: 'srv-05',
    name: 'staging-api',
    hostname: 'staging-api.example.net',
    ip: '159.89.10.51',
    os: 'Rocky Linux 9',
    provider: 'vps',
    env: 'staging',
    status: 'online',
    location: 'Singapore · DigitalOcean',
    agentVersion: '0.1.0',
    uptimeSec: 86400 * 12,
    cpuCores: 2,
    ramTotalGb: 2,
    diskTotalGb: 50,
    metrics: { cpu: 22, ram: 67, disk: 44, swap: 6, load1: 0.7, netIn: 1.4, netOut: 2.2 },
    tags: ['nodejs', 'pm2'],
    lastSeen: ago(0.4),
    modeOverride: null,
    services: [
      { name: 'pm2-api', status: 'running', port: 3000 },
      { name: 'nginx', status: 'running', port: 80 },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
  {
    id: 'srv-06',
    name: 'lab-ubuntu-01',
    hostname: 'lab-ubuntu-01',
    ip: '192.168.56.101',
    os: 'Ubuntu 24.04 LTS',
    provider: 'virtualbox',
    env: 'lab',
    status: 'online',
    location: 'Laptop · VirtualBox',
    agentVersion: '0.1.0',
    uptimeSec: 3600 * 5,
    cpuCores: 2,
    ramTotalGb: 2,
    diskTotalGb: 25,
    metrics: { cpu: 9, ram: 38, disk: 31, swap: 0, load1: 0.12, netIn: 0.4, netOut: 0.3 },
    tags: ['testing'],
    lastSeen: ago(0.1),
    modeOverride: null,
    services: [
      { name: 'ssh', status: 'running', port: 22 },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
  {
    id: 'srv-07',
    name: 'lab-debian-02',
    hostname: 'lab-debian-02',
    ip: '192.168.56.102',
    os: 'Debian 12',
    provider: 'virtualbox',
    env: 'lab',
    status: 'offline',
    location: 'Laptop · VirtualBox',
    agentVersion: '0.1.0',
    uptimeSec: 0,
    cpuCores: 1,
    ramTotalGb: 1,
    diskTotalGb: 20,
    metrics: { cpu: 0, ram: 0, disk: 22, swap: 0, load1: 0, netIn: 0, netOut: 0 },
    tags: ['testing'],
    lastSeen: ago(185),
    modeOverride: null,
    services: [{ name: 'hyperview-agent', status: 'stopped' }],
  },
  {
    id: 'srv-08',
    name: 'backup-nas',
    hostname: 'nas.home.lan',
    ip: '192.168.1.5',
    os: 'Debian 12',
    provider: 'baremetal',
    env: 'production',
    status: 'online',
    location: 'Home Lab · Rak',
    agentVersion: '0.1.0',
    uptimeSec: 86400 * 130,
    cpuCores: 4,
    ramTotalGb: 8,
    diskTotalGb: 4000,
    metrics: { cpu: 6, ram: 29, disk: 81, swap: 0, load1: 0.3, netIn: 0.9, netOut: 0.2 },
    tags: ['backup', 'samba'],
    lastSeen: ago(0.2),
    modeOverride: 'manual',
    services: [
      { name: 'smbd', status: 'running', port: 445 },
      { name: 'restic-backup.timer', status: 'running' },
      { name: 'hyperview-agent', status: 'running' },
    ],
  },
]

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------
export const incidents: Incident[] = [
  {
    id: 'INC-1042',
    serverId: 'srv-03',
    title: { id: 'CPU & RAM tinggi di cbt-server', en: 'High CPU & RAM on cbt-server' },
    severity: 'critical',
    status: 'waiting_approval',
    metric: 'cpu',
    value: 97,
    startedAt: ago(14),
    resolvedAt: null,
    aiSummary: {
      id: 'Worker php-fpm menumpuk karena query lambat di `submit.php`. Pool php-fpm penuh (max_children tercapai) dan swap mulai terpakai.',
      en: 'php-fpm workers are piling up due to slow queries in `submit.php`. The php-fpm pool is saturated (max_children reached) and swap is in use.',
    },
    rootCause: {
      id: 'Query tanpa index pada tabel `jawaban` saat ujian serentak.',
      en: 'Unindexed query on the `jawaban` table during a concurrent exam.',
    },
    timeline: [
      { at: ago(14), type: 'alert', message: { id: 'Alert HighCPU menyala (97% selama 5 menit)', en: 'HighCPU alert fired (97% for 5 minutes)' } },
      { at: ago(13), type: 'ai', message: { id: 'AI mulai investigasi: mengambil metrik, proses teratas, dan log', en: 'AI started investigating: fetching metrics, top processes and logs' } },
      { at: ago(12), type: 'ai', message: { id: 'AI menemukan 48 worker php-fpm aktif dan error "max_children reached"', en: 'AI found 48 active php-fpm workers and "max_children reached" errors' } },
      { at: ago(11), type: 'approval', message: { id: 'AI mengusulkan reload php-fpm (risiko low) — menunggu approval karena server production', en: 'AI proposed php-fpm reload (low risk) — waiting for approval because server is production' } },
    ],
  },
  {
    id: 'INC-1041',
    serverId: 'srv-02',
    title: { id: 'Penggunaan RAM tinggi di db-prod-01', en: 'High RAM usage on db-prod-01' },
    severity: 'warning',
    status: 'investigating',
    metric: 'ram',
    value: 88,
    startedAt: ago(42),
    resolvedAt: null,
    aiSummary: {
      id: 'InnoDB buffer pool memakai 11 GB dari 16 GB. Masih wajar tapi tren naik 6% dalam 24 jam terakhir.',
      en: 'InnoDB buffer pool uses 11 GB of 16 GB. Still normal but trending up 6% in the last 24 hours.',
    },
    rootCause: null,
    timeline: [
      { at: ago(42), type: 'alert', message: { id: 'Alert HighRAM menyala (88%)', en: 'HighRAM alert fired (88%)' } },
      { at: ago(41), type: 'ai', message: { id: 'AI investigasi — server dalam mode Manual, AI hanya memberi saran', en: 'AI investigating — server is in Manual mode, AI will only suggest' } },
    ],
  },
  {
    id: 'INC-1040',
    serverId: 'srv-06',
    title: { id: 'Disk hampir penuh di lab-ubuntu-01', en: 'Disk almost full on lab-ubuntu-01' },
    severity: 'warning',
    status: 'resolved',
    metric: 'disk',
    value: 91,
    startedAt: ago(60 * 5),
    resolvedAt: ago(60 * 5 - 3),
    aiSummary: {
      id: 'Log journald dan cache apt memakan 6 GB. AI menjalankan pembersihan otomatis (mode Full Access) dan disk turun ke 31%.',
      en: 'journald logs and apt cache used 6 GB. AI ran automatic cleanup (Full Access mode) and disk dropped to 31%.',
    },
    rootCause: { id: 'Log journald tidak dibatasi.', en: 'Unbounded journald logs.' },
    timeline: [
      { at: ago(300), type: 'alert', message: { id: 'Alert DiskFull menyala (91%)', en: 'DiskFull alert fired (91%)' } },
      { at: ago(299), type: 'ai', message: { id: 'AI menemukan /var/log/journal 4.8 GB dan /var/cache/apt 1.2 GB', en: 'AI found /var/log/journal 4.8 GB and /var/cache/apt 1.2 GB' } },
      { at: ago(298), type: 'action', message: { id: 'Auto-eksekusi: journalctl --vacuum-size=200M && apt-get clean', en: 'Auto-executed: journalctl --vacuum-size=200M && apt-get clean' } },
      { at: ago(297), type: 'resolved', message: { id: 'Verifikasi: disk 31%. Insiden ditutup otomatis', en: 'Verified: disk at 31%. Incident closed automatically' } },
    ],
  },
  {
    id: 'INC-1039',
    serverId: 'srv-07',
    title: { id: 'Agent offline: lab-debian-02', en: 'Agent offline: lab-debian-02' },
    severity: 'info',
    status: 'open',
    metric: 'cpu',
    value: 0,
    startedAt: ago(185),
    resolvedAt: null,
    aiSummary: {
      id: 'Agent tidak mengirim heartbeat selama 3 jam. Kemungkinan VM dimatikan di VirtualBox.',
      en: 'Agent has not sent a heartbeat for 3 hours. The VM was probably powered off in VirtualBox.',
    },
    rootCause: null,
    timeline: [
      { at: ago(185), type: 'alert', message: { id: 'Heartbeat agent hilang', en: 'Agent heartbeat lost' } },
    ],
  },
  {
    id: 'INC-1038',
    serverId: 'srv-01',
    title: { id: 'Nginx 502 Bad Gateway meningkat', en: 'Nginx 502 Bad Gateway spike' },
    severity: 'warning',
    status: 'resolved',
    metric: 'cpu',
    value: 78,
    startedAt: ago(60 * 26),
    resolvedAt: ago(60 * 26 - 9),
    aiSummary: {
      id: 'php8.3-fpm crash karena OOM pada satu worker. Admin menyetujui restart php-fpm, error 502 hilang.',
      en: 'php8.3-fpm crashed due to OOM in one worker. Admin approved php-fpm restart, 502 errors gone.',
    },
    rootCause: { id: 'memory_limit PHP terlalu besar untuk RAM tersedia.', en: 'PHP memory_limit too high for available RAM.' },
    timeline: [
      { at: ago(1560), type: 'alert', message: { id: 'Rasio 5xx > 5%', en: '5xx ratio > 5%' } },
      { at: ago(1558), type: 'approval', message: { id: 'AI mengusulkan restart php8.3-fpm', en: 'AI proposed restarting php8.3-fpm' } },
      { at: ago(1553), type: 'action', message: { id: 'Admin menyetujui, restart berhasil', en: 'Admin approved, restart succeeded' } },
      { at: ago(1551), type: 'resolved', message: { id: 'Rasio 5xx kembali 0.1%', en: '5xx ratio back to 0.1%' } },
    ],
  },
  {
    id: 'INC-1037',
    serverId: 'srv-04',
    title: { id: 'Sertifikat TLS akan kedaluwarsa', en: 'TLS certificate expiring soon' },
    severity: 'info',
    status: 'ignored',
    metric: 'cpu',
    value: 0,
    startedAt: ago(60 * 50),
    resolvedAt: null,
    aiSummary: {
      id: 'Caddy akan memperbarui sertifikat otomatis. Tidak perlu tindakan.',
      en: 'Caddy will renew the certificate automatically. No action needed.',
    },
    rootCause: null,
    timeline: [
      { at: ago(3000), type: 'alert', message: { id: 'Sertifikat berakhir dalam 14 hari', en: 'Certificate expires in 14 days' } },
      { at: ago(2990), type: 'note', message: { id: 'Admin mengabaikan insiden', en: 'Admin ignored the incident' } },
    ],
  },
]

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------
export const approvals: Approval[] = [
  {
    id: 'APR-301',
    serverId: 'srv-03',
    incidentId: 'INC-1042',
    tool: 'reload_service',
    params: { service: 'php8.2-fpm' },
    risk: 'low',
    reason: {
      id: 'Pool php-fpm penuh (48/50 worker) dan banyak worker hang > 30 detik. Reload akan mengganti worker secara graceful tanpa memutus request aktif.',
      en: 'php-fpm pool is saturated (48/50 workers) with many workers hung > 30s. A reload gracefully replaces workers without dropping active requests.',
    },
    plan: [
      { id: 'Cek status php8.2-fpm', en: 'Check php8.2-fpm status' },
      { id: 'Jalankan systemctl reload php8.2-fpm', en: 'Run systemctl reload php8.2-fpm' },
      { id: 'Verifikasi CPU turun < 70% dalam 2 menit', en: 'Verify CPU drops below 70% within 2 minutes' },
    ],
    preview: 'systemctl reload php8.2-fpm',
    rollback: 'systemctl restart php8.2-fpm',
    requestedAt: ago(11),
    requestedBy: 'ai',
    status: 'pending',
    decidedAt: null,
  },
  {
    id: 'APR-302',
    serverId: 'srv-03',
    incidentId: 'INC-1042',
    tool: 'edit_config',
    params: { file: '/etc/php/8.2/fpm/pool.d/www.conf' },
    risk: 'medium',
    reason: {
      id: 'Supaya tidak terulang saat ujian serentak, naikkan pm.max_children dari 50 ke 64 dan aktifkan request_terminate_timeout.',
      en: 'To prevent recurrence during concurrent exams, raise pm.max_children from 50 to 64 and enable request_terminate_timeout.',
    },
    plan: [
      { id: 'Backup www.conf', en: 'Backup www.conf' },
      { id: 'Terapkan perubahan konfigurasi', en: 'Apply configuration change' },
      { id: 'Uji konfigurasi: php-fpm8.2 -t', en: 'Test config: php-fpm8.2 -t' },
      { id: 'Reload php8.2-fpm', en: 'Reload php8.2-fpm' },
    ],
    preview: `--- /etc/php/8.2/fpm/pool.d/www.conf
+++ /etc/php/8.2/fpm/pool.d/www.conf
@@ -113,7 +113,7 @@
-pm.max_children = 50
+pm.max_children = 64
@@ -400,1 +400,1 @@
-;request_terminate_timeout = 0
+request_terminate_timeout = 60s`,
    rollback: 'cp /etc/php/8.2/fpm/pool.d/www.conf.bak /etc/php/8.2/fpm/pool.d/www.conf && systemctl reload php8.2-fpm',
    requestedAt: ago(10),
    requestedBy: 'ai',
    status: 'pending',
    decidedAt: null,
  },
  {
    id: 'APR-303',
    serverId: 'srv-02',
    incidentId: 'INC-1041',
    tool: 'run_script',
    params: { description: 'Flush query cache & analyze tables' },
    risk: 'high',
    reason: {
      id: 'Server dalam mode Manual. AI menyarankan ANALYZE TABLE pada 3 tabel terbesar untuk memperbarui statistik optimizer.',
      en: 'Server is in Manual mode. AI suggests ANALYZE TABLE on the 3 largest tables to refresh optimizer statistics.',
    },
    plan: [
      { id: 'Snapshot data (mysqldump struktur)', en: 'Snapshot (mysqldump schema)' },
      { id: 'ANALYZE TABLE jawaban, peserta, soal', en: 'ANALYZE TABLE jawaban, peserta, soal' },
      { id: 'Bandingkan memori sebelum/sesudah', en: 'Compare memory before/after' },
    ],
    preview: `mysqldump --no-data cbt > /var/backups/cbt-schema-$(date +%F).sql
mysql -e "ANALYZE TABLE cbt.jawaban, cbt.peserta, cbt.soal;"`,
    rollback: null,
    requestedAt: ago(38),
    requestedBy: 'ai',
    status: 'pending',
    decidedAt: null,
  },
  {
    id: 'APR-298',
    serverId: 'srv-01',
    incidentId: 'INC-1038',
    tool: 'restart_service',
    params: { service: 'php8.3-fpm' },
    risk: 'low',
    reason: { id: 'php8.3-fpm crash, menyebabkan 502.', en: 'php8.3-fpm crashed, causing 502s.' },
    plan: [{ id: 'Restart php8.3-fpm', en: 'Restart php8.3-fpm' }],
    preview: 'systemctl restart php8.3-fpm',
    rollback: null,
    requestedAt: ago(1558),
    requestedBy: 'ai',
    status: 'approved',
    decidedAt: ago(1553),
  },
  {
    id: 'APR-295',
    serverId: 'srv-04',
    incidentId: null,
    tool: 'install_package',
    params: { package: 'fail2ban' },
    risk: 'medium',
    reason: { id: 'Terdeteksi 1.200 percobaan login SSH gagal dalam 1 jam.', en: 'Detected 1,200 failed SSH login attempts in 1 hour.' },
    plan: [{ id: 'apt install fail2ban', en: 'apt install fail2ban' }],
    preview: 'apt-get install -y fail2ban',
    rollback: 'apt-get remove -y fail2ban',
    requestedAt: ago(4000),
    requestedBy: 'ai',
    status: 'rejected',
    decidedAt: ago(3990),
  },
]

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------
export const jobs: Job[] = [
  {
    id: 'JOB-5012',
    serverId: 'srv-06',
    title: { id: 'Pembersihan disk otomatis', en: 'Automatic disk cleanup' },
    kind: 'action',
    tool: 'clear_cache',
    status: 'success',
    triggeredBy: 'ai',
    approvalId: null,
    startedAt: ago(298),
    finishedAt: ago(297),
    log: [
      '[policy] mode=autonomous risk=low decision=ALLOW',
      '$ journalctl --vacuum-size=200M',
      'Vacuuming done, freed 4.6G of archived journals from /var/log/journal.',
      '$ apt-get clean',
      '[verify] disk usage: 91% -> 31%',
      '[done] exit code 0',
    ],
  },
  {
    id: 'JOB-5011',
    serverId: 'srv-06',
    title: { id: 'Recipe: nginx', en: 'Recipe: nginx' },
    kind: 'recipe',
    tool: 'run_recipe',
    status: 'success',
    triggeredBy: 'admin',
    approvalId: null,
    startedAt: ago(320),
    finishedAt: ago(317),
    log: [
      '[recipe] nginx v1.0.0 params={server_name: lab.local, enable_ssl: false}',
      '[check] nginx not installed, port 80 free',
      '[apply] apt-get update',
      '[apply] apt-get install -y nginx',
      '[apply] writing /etc/nginx/sites-available/lab.local',
      '[apply] nginx -t: syntax is ok',
      '[apply] systemctl enable --now nginx',
      '[verify] curl -sI http://localhost -> HTTP/1.1 200 OK',
      '[done] recipe finished in 2m 41s',
    ],
  },
  {
    id: 'JOB-5010',
    serverId: 'srv-01',
    title: { id: 'Restart php8.3-fpm', en: 'Restart php8.3-fpm' },
    kind: 'action',
    tool: 'restart_service',
    status: 'success',
    triggeredBy: 'ai',
    approvalId: 'APR-298',
    startedAt: ago(1553),
    finishedAt: ago(1553),
    log: [
      '[policy] mode=supervised risk=low env=production decision=REQUIRE_APPROVAL',
      '[approval] APR-298 approved by admin',
      '$ systemctl restart php8.3-fpm',
      '[verify] php8.3-fpm active (running)',
      '[done] exit code 0',
    ],
  },
  {
    id: 'JOB-5009',
    serverId: 'srv-05',
    title: { id: 'Recipe: nodejs-pm2', en: 'Recipe: nodejs-pm2' },
    kind: 'recipe',
    tool: 'run_recipe',
    status: 'failed',
    triggeredBy: 'admin',
    approvalId: null,
    startedAt: ago(2880),
    finishedAt: ago(2876),
    log: [
      '[recipe] nodejs-pm2 v1.0.0 params={node_version: 22}',
      '[check] OS Rocky Linux 9 detected',
      '[apply] dnf module enable nodejs:22',
      'Error: Unable to find a match: nodejs:22',
      '[rollback] nothing to roll back',
      '[done] exit code 1',
    ],
  },
  {
    id: 'JOB-5008',
    serverId: 'srv-04',
    title: { id: 'Recipe: ufw-basic', en: 'Recipe: ufw-basic' },
    kind: 'recipe',
    tool: 'run_recipe',
    status: 'rolled_back',
    triggeredBy: 'ai',
    approvalId: null,
    startedAt: ago(5000),
    finishedAt: ago(4996),
    log: [
      '[recipe] ufw-basic v1.0.0 params={allow: 22,80,443}',
      '[apply] ufw allow 22/tcp',
      '[apply] ufw allow 80,443/tcp',
      '[apply] ufw --force enable',
      '[verify] agent heartbeat check... FAILED (port 8443 blocked)',
      '[rollback] ufw disable',
      '[done] rolled back, agent reconnected',
    ],
  },
]

// ---------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------
export const recipes: Recipe[] = [
  {
    id: 'nginx',
    name: 'nginx',
    description: { id: 'Pasang dan konfigurasi Nginx sebagai web server / reverse proxy.', en: 'Install and configure Nginx as a web server / reverse proxy.' },
    category: 'web',
    version: '1.0.0',
    risk: 'medium',
    os: ['Ubuntu', 'Debian'],
    params: [
      { name: 'server_name', type: 'string', required: true, description: { id: 'Domain atau hostname', en: 'Domain or hostname' } },
      { name: 'enable_ssl', type: 'boolean', default: false, description: { id: "Aktifkan HTTPS (Let's Encrypt)", en: "Enable HTTPS (Let's Encrypt)" } },
      { name: 'upstream', type: 'string', default: '', description: { id: 'Alamat upstream jika reverse proxy', en: 'Upstream address for reverse proxy' } },
    ],
    steps: {
      check: { id: 'Cek OS, port 80/443 kosong, nginx belum terpasang', en: 'Check OS, ports 80/443 free, nginx not installed' },
      apply: { id: 'apt install nginx, tulis server block, nginx -t, enable service', en: 'apt install nginx, write server block, nginx -t, enable service' },
      verify: { id: 'curl localhost mengembalikan HTTP 200', en: 'curl localhost returns HTTP 200' },
      rollback: { id: 'Hapus server block, stop & uninstall nginx', en: 'Remove server block, stop & uninstall nginx' },
    },
    builtin: true,
  },
  {
    id: 'lemp-stack',
    name: 'lemp-stack',
    description: { id: 'Nginx + PHP-FPM + MariaDB siap pakai untuk aplikasi PHP (Laravel, CBT, dll).', en: 'Nginx + PHP-FPM + MariaDB ready for PHP apps (Laravel, CBT, etc).' },
    category: 'web',
    version: '1.1.0',
    risk: 'medium',
    os: ['Ubuntu', 'Debian'],
    params: [
      { name: 'server_name', type: 'string', required: true, description: { id: 'Domain atau hostname', en: 'Domain or hostname' } },
      { name: 'php_version', type: 'select', options: ['8.1', '8.2', '8.3'], default: '8.3', description: { id: 'Versi PHP', en: 'PHP version' } },
      { name: 'db_name', type: 'string', default: 'app', description: { id: 'Nama database awal', en: 'Initial database name' } },
    ],
    steps: {
      check: { id: 'Cek OS, port, dan paket yang bentrok (apache2)', en: 'Check OS, ports and conflicting packages (apache2)' },
      apply: { id: 'Pasang nginx, php-fpm + ekstensi umum, mariadb, buat database & user', en: 'Install nginx, php-fpm + common extensions, mariadb, create database & user' },
      verify: { id: 'phpinfo() terbaca lewat nginx, koneksi DB berhasil', en: 'phpinfo() served via nginx, DB connection works' },
      rollback: { id: 'Hapus paket & konfigurasi yang dipasang recipe', en: 'Remove packages & config installed by the recipe' },
    },
    builtin: true,
  },
  {
    id: 'docker',
    name: 'docker',
    description: { id: 'Docker Engine + Compose plugin dari repo resmi Docker.', en: 'Docker Engine + Compose plugin from the official Docker repo.' },
    category: 'container',
    version: '1.0.0',
    risk: 'medium',
    os: ['Ubuntu', 'Debian', 'Rocky'],
    params: [
      { name: 'add_user', type: 'string', default: '', description: { id: 'User yang dimasukkan ke grup docker', en: 'User to add to the docker group' } },
    ],
    steps: {
      check: { id: 'Cek OS & docker belum terpasang', en: 'Check OS & docker not installed' },
      apply: { id: 'Tambah repo resmi, pasang docker-ce & compose plugin, enable service', en: 'Add official repo, install docker-ce & compose plugin, enable service' },
      verify: { id: 'docker run hello-world berhasil', en: 'docker run hello-world succeeds' },
      rollback: { id: 'Uninstall paket docker & hapus repo', en: 'Uninstall docker packages & remove repo' },
    },
    builtin: true,
  },
  {
    id: 'ufw-basic',
    name: 'ufw-basic',
    description: { id: 'Firewall dasar dengan UFW. Port agent HyperView selalu diizinkan.', en: 'Basic firewall with UFW. The HyperView agent port is always allowed.' },
    category: 'security',
    version: '1.0.0',
    risk: 'high',
    os: ['Ubuntu', 'Debian'],
    params: [
      { name: 'allow_ports', type: 'string', default: '22,80,443', description: { id: 'Port yang diizinkan (koma)', en: 'Allowed ports (comma separated)' } },
    ],
    steps: {
      check: { id: 'Cek ufw tersedia & simpan rules lama', en: 'Check ufw available & save current rules' },
      apply: { id: 'Default deny incoming, allow port terpilih, enable ufw', en: 'Default deny incoming, allow chosen ports, enable ufw' },
      verify: { id: 'Heartbeat agent tetap jalan & SSH masih bisa', en: 'Agent heartbeat alive & SSH still reachable' },
      rollback: { id: 'ufw disable & pulihkan rules lama', en: 'ufw disable & restore previous rules' },
    },
    builtin: true,
  },
  {
    id: 'nodejs-pm2',
    name: 'nodejs-pm2',
    description: { id: 'Node.js LTS + PM2 untuk menjalankan aplikasi Node di background.', en: 'Node.js LTS + PM2 to run Node apps in the background.' },
    category: 'runtime',
    version: '1.0.0',
    risk: 'medium',
    os: ['Ubuntu', 'Debian'],
    params: [
      { name: 'node_version', type: 'select', options: ['20', '22', '24'], default: '22', description: { id: 'Versi Node.js', en: 'Node.js version' } },
    ],
    steps: {
      check: { id: 'Cek OS & versi node yang ada', en: 'Check OS & existing node version' },
      apply: { id: 'Pasang Node dari NodeSource, npm i -g pm2, pm2 startup', en: 'Install Node from NodeSource, npm i -g pm2, pm2 startup' },
      verify: { id: 'node -v & pm2 -v sesuai', en: 'node -v & pm2 -v match' },
      rollback: { id: 'Uninstall node & pm2', en: 'Uninstall node & pm2' },
    },
    builtin: true,
  },
  {
    id: 'hardening-basic',
    name: 'hardening-basic',
    description: { id: 'Hardening dasar: fail2ban, unattended-upgrades, nonaktifkan login root SSH.', en: 'Basic hardening: fail2ban, unattended-upgrades, disable SSH root login.' },
    category: 'security',
    version: '0.9.0',
    risk: 'high',
    os: ['Ubuntu', 'Debian'],
    params: [
      { name: 'disable_password_auth', type: 'boolean', default: false, description: { id: 'Matikan login SSH dengan password', en: 'Disable SSH password login' } },
    ],
    steps: {
      check: { id: 'Pastikan ada user non-root dengan sudo & SSH key', en: 'Ensure a non-root sudo user with SSH key exists' },
      apply: { id: 'Pasang fail2ban & unattended-upgrades, ubah sshd_config', en: 'Install fail2ban & unattended-upgrades, edit sshd_config' },
      verify: { id: 'sshd -t valid, fail2ban aktif', en: 'sshd -t valid, fail2ban active' },
      rollback: { id: 'Pulihkan sshd_config dari backup', en: 'Restore sshd_config from backup' },
    },
    builtin: true,
  },
]

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
export const reports: Report[] = [
  {
    id: 'RPT-0310',
    type: 'daily',
    title: { id: 'Laporan Harian — Kemarin', en: 'Daily Report — Yesterday' },
    periodStart: ago(60 * 48),
    periodEnd: ago(60 * 24),
    createdAt: ago(60 * 17),
    summary: {
      id: 'Infrastruktur secara umum sehat. 2 insiden terjadi, 1 diselesaikan otomatis oleh AI. db-prod-01 perlu perhatian karena tren RAM naik.',
      en: 'Infrastructure is generally healthy. 2 incidents occurred, 1 resolved automatically by AI. db-prod-01 needs attention due to rising RAM trend.',
    },
    highlights: [
      { label: { id: 'Uptime rata-rata', en: 'Average uptime' }, value: '99.94%', trend: 'flat' },
      { label: { id: 'Insiden', en: 'Incidents' }, value: '2', trend: 'down' },
      { label: { id: 'Aksi AI', en: 'AI actions' }, value: '5', trend: 'up' },
      { label: { id: 'CPU rata-rata', en: 'Average CPU' }, value: '27%', trend: 'flat' },
    ],
    content: {
      id: `## Ringkasan
Infrastruktur secara umum **sehat**. 7 dari 8 server online sepanjang hari.

## Insiden
| ID | Server | Status |
|---|---|---|
| INC-1040 | lab-ubuntu-01 | Selesai otomatis (AI) |
| INC-1038 | web-prod-01 | Selesai (disetujui admin) |

## Perhatian
- **db-prod-01**: RAM naik 6% dalam 24 jam (sekarang 88%). Disarankan evaluasi \`innodb_buffer_pool_size\`.
- **backup-nas**: disk 81%. Perkiraan penuh dalam ±38 hari.

## Rekomendasi
1. Tambah index pada tabel \`jawaban\` di cbt-server sebelum ujian berikutnya.
2. Jadwalkan pembersihan snapshot lama di backup-nas.`,
      en: `## Summary
Infrastructure is generally **healthy**. 7 of 8 servers were online all day.

## Incidents
| ID | Server | Status |
|---|---|---|
| INC-1040 | lab-ubuntu-01 | Auto-resolved (AI) |
| INC-1038 | web-prod-01 | Resolved (admin approved) |

## Attention
- **db-prod-01**: RAM up 6% in 24h (now 88%). Consider tuning \`innodb_buffer_pool_size\`.
- **backup-nas**: disk at 81%. Estimated full in ~38 days.

## Recommendations
1. Add an index on the \`jawaban\` table on cbt-server before the next exam.
2. Schedule cleanup of old snapshots on backup-nas.`,
    },
  },
  {
    id: 'RPT-0309',
    type: 'weekly',
    title: { id: 'Laporan Mingguan — Minggu 49', en: 'Weekly Report — Week 49' },
    periodStart: ago(60 * 24 * 8),
    periodEnd: ago(60 * 24),
    createdAt: ago(60 * 24),
    summary: {
      id: '9 insiden minggu ini (turun 25%). AI menangani 6 secara otomatis atau dengan approval. Tidak ada downtime production.',
      en: '9 incidents this week (down 25%). AI handled 6 automatically or with approval. No production downtime.',
    },
    highlights: [
      { label: { id: 'Insiden', en: 'Incidents' }, value: '9', trend: 'down' },
      { label: { id: 'MTTR', en: 'MTTR' }, value: '6m 12s', trend: 'down' },
      { label: { id: 'Aksi AI', en: 'AI actions' }, value: '21', trend: 'up' },
      { label: { id: 'Biaya AI', en: 'AI cost' }, value: '$0.84', trend: 'flat' },
    ],
    content: {
      id: `## Ringkasan Minggu Ini
- 9 insiden (minggu lalu 12)
- Waktu pemulihan rata-rata (MTTR) **6 menit 12 detik**
- Tidak ada downtime di server production

## Server Paling Bermasalah
1. **cbt-server** — 4 insiden, semua terkait beban saat ujian
2. **db-prod-01** — 2 insiden RAM

## Kapasitas
| Server | Disk | Perkiraan penuh |
|---|---|---|
| backup-nas | 81% | ±38 hari |
| db-prod-01 | 72% | ±95 hari |`,
      en: `## This Week
- 9 incidents (last week 12)
- Mean time to recovery (MTTR) **6 min 12 s**
- No downtime on production servers

## Most Problematic Servers
1. **cbt-server** — 4 incidents, all exam-load related
2. **db-prod-01** — 2 RAM incidents

## Capacity
| Server | Disk | Estimated full |
|---|---|---|
| backup-nas | 81% | ~38 days |
| db-prod-01 | 72% | ~95 days |`,
    },
  },
  {
    id: 'RPT-0308',
    type: 'incident',
    title: { id: 'Laporan Insiden INC-1038', en: 'Incident Report INC-1038' },
    periodStart: ago(1560),
    periodEnd: ago(1551),
    createdAt: ago(1540),
    summary: {
      id: 'Nginx 502 di web-prod-01 selama 9 menit karena php8.3-fpm crash (OOM). Diselesaikan dengan restart setelah approval admin.',
      en: 'Nginx 502 on web-prod-01 for 9 minutes due to php8.3-fpm crash (OOM). Resolved with a restart after admin approval.',
    },
    highlights: [
      { label: { id: 'Durasi', en: 'Duration' }, value: '9m' },
      { label: { id: 'Dampak', en: 'Impact' }, value: '5xx 7.2%' },
    ],
    content: {
      id: `## Kronologi
- **T+0** alert rasio 5xx > 5%
- **T+2m** AI mengusulkan restart php8.3-fpm
- **T+7m** admin menyetujui, restart berhasil
- **T+9m** rasio 5xx kembali normal

## Akar Masalah
\`memory_limit\` PHP 512M terlalu besar untuk 8 GB RAM dengan 20 worker.

## Tindak Lanjut
- Turunkan \`memory_limit\` ke 256M`,
      en: `## Timeline
- **T+0** 5xx ratio > 5% alert
- **T+2m** AI proposed restarting php8.3-fpm
- **T+7m** admin approved, restart succeeded
- **T+9m** 5xx ratio back to normal

## Root Cause
PHP \`memory_limit\` of 512M is too high for 8 GB RAM with 20 workers.

## Follow-up
- Lower \`memory_limit\` to 256M`,
    },
  },
]

// ---------------------------------------------------------------------------
// Alert rules
// ---------------------------------------------------------------------------
export const alertRules: AlertRule[] = [
  { id: 'AR-1', name: 'HighCPU', metric: 'cpu', operator: '>', threshold: 90, durationMin: 5, severity: 'critical', scope: 'all', enabled: true, aiAutoInvestigate: true },
  { id: 'AR-2', name: 'HighRAM', metric: 'ram', operator: '>', threshold: 85, durationMin: 5, severity: 'warning', scope: 'all', enabled: true, aiAutoInvestigate: true },
  { id: 'AR-3', name: 'DiskFull', metric: 'disk', operator: '>', threshold: 90, durationMin: 1, severity: 'warning', scope: 'all', enabled: true, aiAutoInvestigate: true },
  { id: 'AR-4', name: 'SwapHeavy', metric: 'swap', operator: '>', threshold: 50, durationMin: 10, severity: 'warning', scope: 'production', enabled: true, aiAutoInvestigate: false },
  { id: 'AR-5', name: 'HighLoad', metric: 'load1', operator: '>', threshold: 4, durationMin: 10, severity: 'info', scope: 'production', enabled: false, aiAutoInvestigate: false },
  { id: 'AR-6', name: 'NetSpike', metric: 'netOut', operator: '>', threshold: 100, durationMin: 5, severity: 'info', scope: 'srv-04', enabled: true, aiAutoInvestigate: false },
]

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------
export const auditLog: AuditEntry[] = [
  { id: 'AU-9031', at: ago(10), actor: 'ai', actorName: 'HyperView AI', action: 'approval.request', target: 'cbt-server', decision: 'REQUIRE_APPROVAL', detail: { id: 'edit_config www.conf (medium) — server production mode Sebagian', en: 'edit_config www.conf (medium) — production server in Supervised mode' }, ip: null },
  { id: 'AU-9030', at: ago(11), actor: 'ai', actorName: 'HyperView AI', action: 'approval.request', target: 'cbt-server', decision: 'REQUIRE_APPROVAL', detail: { id: 'reload_service php8.2-fpm (low) — env production mewajibkan approval', en: 'reload_service php8.2-fpm (low) — production env requires approval' }, ip: null },
  { id: 'AU-9029', at: ago(12), actor: 'ai', actorName: 'HyperView AI', action: 'tool.call', target: 'cbt-server', decision: 'ALLOW', detail: { id: 'get_top_processes (read)', en: 'get_top_processes (read)' }, ip: null },
  { id: 'AU-9028', at: ago(13), actor: 'ai', actorName: 'HyperView AI', action: 'tool.call', target: 'cbt-server', decision: 'ALLOW', detail: { id: 'get_metrics cpu,ram 1h (read)', en: 'get_metrics cpu,ram 1h (read)' }, ip: null },
  { id: 'AU-9027', at: ago(14), actor: 'system', actorName: 'alert-engine', action: 'incident.open', target: 'cbt-server', decision: null, detail: { id: 'INC-1042 HighCPU 97%', en: 'INC-1042 HighCPU 97%' }, ip: null },
  { id: 'AU-9026', at: ago(38), actor: 'ai', actorName: 'HyperView AI', action: 'approval.request', target: 'db-prod-01', decision: 'REQUIRE_APPROVAL', detail: { id: 'run_script (high) — server mode Manual', en: 'run_script (high) — server in Manual mode' }, ip: null },
  { id: 'AU-9025', at: ago(55), actor: 'admin', actorName: 'admin', action: 'auth.login', target: 'dashboard', decision: null, detail: { id: 'Login berhasil dengan 2FA', en: 'Login succeeded with 2FA' }, ip: '192.168.1.10' },
  { id: 'AU-9024', at: ago(120), actor: 'ai', actorName: 'HyperView AI', action: 'tool.call', target: 'vps-sg-01', decision: 'DENY', detail: { id: 'run_script "iptables -F" diblokir hard-deny list', en: 'run_script "iptables -F" blocked by hard-deny list' }, ip: null },
  { id: 'AU-9023', at: ago(185), actor: 'agent', actorName: 'lab-debian-02', action: 'agent.disconnect', target: 'lab-debian-02', decision: null, detail: { id: 'Heartbeat hilang', en: 'Heartbeat lost' }, ip: '192.168.56.102' },
  { id: 'AU-9022', at: ago(298), actor: 'ai', actorName: 'HyperView AI', action: 'job.execute', target: 'lab-ubuntu-01', decision: 'ALLOW', detail: { id: 'clear_cache (low) — mode Full Access', en: 'clear_cache (low) — Full Access mode' }, ip: null },
  { id: 'AU-9021', at: ago(320), actor: 'admin', actorName: 'admin', action: 'recipe.run', target: 'lab-ubuntu-01', decision: 'ALLOW', detail: { id: 'Recipe nginx v1.0.0', en: 'Recipe nginx v1.0.0' }, ip: '192.168.1.10' },
  { id: 'AU-9020', at: ago(400), actor: 'admin', actorName: 'admin', action: 'policy.update', target: 'env:lab', decision: null, detail: { id: 'Mode env lab diubah ke Full Access (re-auth TOTP)', en: 'Lab env mode changed to Full Access (TOTP re-auth)' }, ip: '192.168.1.10' },
  { id: 'AU-9019', at: ago(480), actor: 'admin', actorName: 'admin', action: 'agent.enroll', target: 'lab-ubuntu-01', decision: null, detail: { id: 'Agent baru terdaftar', en: 'New agent enrolled' }, ip: '192.168.56.101' },
  { id: 'AU-9018', at: ago(1553), actor: 'admin', actorName: 'admin', action: 'approval.approve', target: 'web-prod-01', decision: 'ALLOW', detail: { id: 'APR-298 restart php8.3-fpm', en: 'APR-298 restart php8.3-fpm' }, ip: '192.168.1.10' },
  { id: 'AU-9017', at: ago(2000), actor: 'admin', actorName: 'admin', action: 'provider.update', target: 'OpenRouter', decision: null, detail: { id: 'Model agent diubah', en: 'Agent model changed' }, ip: '192.168.1.10' },
  { id: 'AU-9016', at: ago(3990), actor: 'admin', actorName: 'admin', action: 'approval.reject', target: 'vps-sg-01', decision: 'DENY', detail: { id: 'APR-295 install fail2ban ditolak', en: 'APR-295 install fail2ban rejected' }, ip: '192.168.1.10' },
]

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export const aiProviders: AIProvider[] = [
  {
    id: 'prov-1',
    name: 'OpenRouter',
    type: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-4.5',
    apiKeyMasked: 'sk-or-...9f2a',
    role: 'agent',
    supportsTools: true,
    isDefault: true,
    status: 'ok',
    tokensToday: 182_400,
    costTodayUsd: 0.62,
  },
  {
    id: 'prov-2',
    name: 'DeepSeek',
    type: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    apiKeyMasked: 'sk-...41bc',
    role: 'summary',
    supportsTools: true,
    isDefault: false,
    status: 'ok',
    tokensToday: 54_100,
    costTodayUsd: 0.03,
  },
]

export const notificationChannels: NotificationChannel[] = [
  {
    id: 'ch-telegram',
    type: 'telegram',
    enabled: true,
    available: true,
    config: { botToken: '7012...:AAH...x9Q', chatId: '123456789' },
    events: ['incident', 'approval', 'ai_action', 'report', 'agent_offline'],
  },
  {
    id: 'ch-email',
    type: 'email',
    enabled: false,
    available: true,
    config: { smtpHost: 'smtp.gmail.com', smtpPort: '587', username: '', appPassword: '', toEmail: '' },
    events: ['incident', 'agent_offline', 'report'],
  },
  {
    id: 'ch-discord',
    type: 'discord',
    enabled: false,
    available: true,
    config: { webhookUrl: '', username: 'HyperView Alerts' },
    events: ['incident', 'agent_offline', 'report'],
  },
  {
    id: 'ch-whatsapp',
    type: 'whatsapp',
    enabled: false,
    available: true,
    config: { provider: 'fonnte', phone: '', apiToken: '', apiUrl: '', session: 'default' },
    events: ['incident', 'agent_offline'],
  },
]

export const policySettings: PolicySettings = {
  globalMode: 'supervised',
  envModes: { production: 'supervised', staging: 'supervised', lab: 'autonomous' },
  supervisedMatrix: { read: 'auto', low: 'auto', medium: 'approval', high: 'approval' },
  rateLimitPerHour: 10,
  circuitBreakerFailures: 2,
  maintenanceWindow: { enabled: false, start: '01:00', end: '05:00' },
  autoSnapshotBeforeHigh: true,
  hardDeny: [
    'rm -rf /',
    'mkfs',
    'dd of=/dev/*',
    'iptables -F',
    'userdel / passwd root',
    'systemctl stop hyperview-agent',
    'shutdown / poweroff',
    'curl | sh',
  ],
  killSwitch: false,
}
