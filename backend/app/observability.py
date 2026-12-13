import asyncio
import re
import socket
import ssl
import time
from collections import defaultdict
from datetime import datetime, timezone
from urllib.parse import urlparse

import httpx


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _inspect_ssl_sync(hostname: str, port: int = 443) -> tuple[int | None, str | None]:
    ctx = ssl.create_default_context()
    with socket.create_connection((hostname, port), timeout=5.0) as sock:
        with ctx.wrap_socket(sock, server_hostname=hostname) as ssock:
            cert = ssock.getpeercert()
    if not cert:
        return None, None
    not_after = cert.get("notAfter")
    days_left: int | None = None
    if isinstance(not_after, str):
        dt = datetime.strptime(not_after, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=timezone.utc)
        days_left = max(0, (dt - datetime.now(timezone.utc)).days)
    issuer_parts = cert.get("issuer") or ()
    issuer_name: str | None = None
    for rdn in issuer_parts:
        for k, v in rdn:
            if k in ("organizationName", "commonName"):
                issuer_name = str(v)
                break
        if issuer_name:
            break
    return days_left, issuer_name


async def probe_monitor(mon) -> dict:
    """Perform a live HTTP/HTTPS + SSL or TCP probe and return updated fields."""
    t0 = time.monotonic()
    ok = False
    status_code: int | None = None
    ssl_days: int | None = mon.sslDaysLeft
    ssl_issuer: str | None = mon.sslIssuer
    last_error: str | None = None

    if mon.type == "tcp":
        raw = mon.target.strip()
        if ":" in raw:
            host, port_s = raw.rsplit(":", 1)
            port = int(port_s)
        else:
            host, port = raw, 80
        try:
            conn = asyncio.open_connection(host, port)
            _, writer = await asyncio.wait_for(conn, timeout=5.0)
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass
            ok = True
        except Exception as e:
            last_error = str(e) or "TCP connection failed"
    else:
        url = mon.target.strip()
        if not url.startswith(("http://", "https://")):
            url = f"https://{url}"
        try:
            async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
                res = await client.get(url)
                status_code = res.status_code
                ok = 200 <= res.status_code < 400
                if not ok:
                    last_error = f"HTTP {res.status_code}"
        except Exception as e:
            last_error = str(e) or "HTTP request failed"

        parsed = urlparse(url)
        if ok and parsed.scheme == "https" and parsed.hostname:
            try:
                ssl_days, ssl_issuer = await asyncio.to_thread(
                    _inspect_ssl_sync,
                    parsed.hostname,
                    parsed.port or 443,
                )
            except Exception:
                pass

    latency_ms = max(1, int((time.monotonic() - t0) * 1000))
    now_str = _now_iso()

    history = list(mon.history or [])
    history.append({
        "at": now_str,
        "ok": ok,
        "latencyMs": latency_ms,
        "statusCode": status_code,
    })
    history = history[-24:]

    up_count = sum(1 for h in history if h.get("ok"))
    uptime_pct = round((up_count / len(history)) * 100, 2) if history else 100.0

    if not ok:
        status = "down"
    elif latency_ms > 1200 or (ssl_days is not None and ssl_days < 7):
        status = "degraded"
    else:
        status = "up"

    mon.status = status
    mon.latencyMs = latency_ms
    mon.statusCode = status_code
    mon.sslDaysLeft = ssl_days
    mon.sslIssuer = ssl_issuer
    mon.uptimePct = uptime_pct
    mon.lastChecked = now_str
    mon.lastError = last_error
    mon.history = history
    return {"status": status, "latencyMs": latency_ms, "statusCode": status_code}


# ---------------------------------------------------------------------------
# Loki-style Log Pattern Grouping & Volume Histogram
# ---------------------------------------------------------------------------
_RE_IP = re.compile(r"\b\d{1,3}(?:\.\d{1,3}){3}\b")
_RE_HEX = re.compile(r"\b0x[0-9a-f]+\b|\b[0-9a-f]{8,}\b", re.I)
_RE_TS = re.compile(r"\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b")
_RE_NUM = re.compile(r"\b\d+(?:\.\d+)?\b")


def normalize_log_pattern(msg: str) -> str:
    s = _RE_TS.sub("<ts>", msg)
    s = _RE_IP.sub("<ip>", s)
    s = _RE_HEX.sub("<id>", s)
    s = _RE_NUM.sub("<_>", s)
    return s


def compute_log_patterns(entries: list) -> list[dict]:
    groups: dict[str, dict] = {}
    for e in entries:
        pat = normalize_log_pattern(e.message)
        if pat not in groups:
            groups[pat] = {
                "pattern": pat,
                "count": 0,
                "level": e.level,
                "services": set(),
                "serverIds": set(),
                "sampleMessage": e.message,
                "sampleServerId": e.serverId,
                "sampleServerName": e.serverName,
            }
        g = groups[pat]
        g["count"] += 1
        g["services"].add(e.service)
        g["serverIds"].add(e.serverId)
        if e.level == "error":
            g["level"] = "error"
        elif e.level == "warn" and g["level"] == "info":
            g["level"] = "warn"

    out = []
    for g in groups.values():
        out.append({
            "pattern": g["pattern"],
            "count": g["count"],
            "level": g["level"],
            "services": sorted(g["services"]),
            "serverIds": sorted(g["serverIds"]),
            "sampleMessage": g["sampleMessage"],
            "sampleServerId": g["sampleServerId"],
            "sampleServerName": g["sampleServerName"],
        })
    out.sort(key=lambda x: (-x["count"], x["level"] != "error"))
    return out


def compute_log_histogram(entries: list, num_buckets: int = 20, range_str: str = "all") -> dict:
    parsed = []
    for e in entries:
        try:
            dt = datetime.fromisoformat(e.ts.replace("Z", "+00:00"))
            parsed.append((dt.timestamp(), e.level))
        except Exception:
            continue

    range_secs = {"15m": 900.0, "1h": 3600.0, "6h": 21600.0, "24h": 86400.0}
    if range_str in range_secs:
        t_max = datetime.now(timezone.utc).timestamp()
        span = range_secs[range_str]
        t_min = t_max - span
    else:
        if not parsed:
            return {"buckets": [], "info": [], "warn": [], "error": [], "totals": {"info": 0, "warn": 0, "error": 0, "total": 0}}
        t_min = min(t for t, _ in parsed)
        t_max = max(t for t, _ in parsed)
        span = max(60.0, t_max - t_min)

    step = span / num_buckets
    fmt = "%H:%M:%S" if (range_str == "15m" or span <= 1200.0) else "%H:%M"

    buckets = []
    info = [0] * num_buckets
    warn = [0] * num_buckets
    error = [0] * num_buckets

    for i in range(num_buckets):
        bt = datetime.fromtimestamp(t_min + i * step, tz=timezone.utc).astimezone()
        buckets.append(bt.strftime(fmt))

    for t, lvl in parsed:
        if t < t_min or t > t_max + 1.0:
            continue
        idx = min(num_buckets - 1, max(0, int((t - t_min) / step)))
        if lvl == "error":
            error[idx] += 1
        elif lvl == "warn":
            warn[idx] += 1
        else:
            info[idx] += 1

    return {
        "buckets": buckets,
        "info": info,
        "warn": warn,
        "error": error,
        "totals": {
            "info": sum(info),
            "warn": sum(warn),
            "error": sum(error),
            "total": len(entries),
        },
    }


# ---------------------------------------------------------------------------
# Prometheus predict_linear-style Capacity Forecasting
# ---------------------------------------------------------------------------
_GROWTH_RATES = {
    "srv-01": {"disk": 0.25, "ram": 0.15},
    "srv-02": {"disk": 0.15, "ram": 1.45},
    "srv-03": {"disk": 0.45, "ram": 1.80},
    "srv-04": {"disk": 0.18, "ram": 0.05},
    "srv-05": {"disk": 0.22, "ram": 0.35},
    "srv-06": {"disk": 0.12, "ram": 0.05},
    "srv-07": {"disk": 0.0, "ram": 0.0},
    "srv-08": {"disk": 0.38, "ram": 0.02},
}


def compute_server_forecast(srv) -> list[dict]:
    if srv.status == "offline":
        return []
    m = srv.metrics or {}
    rates = _GROWTH_RATES.get(srv.id, {"disk": 0.2, "ram": 0.1})
    out = []
    for metric_key, label_id, label_en in (("disk", "Disk", "Disk"), ("ram", "RAM", "RAM")):
        cur = float(m.get(metric_key, 0))
        slope = float(rates.get(metric_key, 0.15))
        if cur >= 95:
            days = 0
        elif slope <= 0.05:
            days = None
        else:
            days = round((95.0 - cur) / slope)

        if cur >= 90 or (days is not None and days <= 7):
            status = "critical"
        elif cur >= 80 or (days is not None and days <= 45):
            status = "warning"
        else:
            status = "stable"

        if days == 0:
            summary_id = f"{label_id} sudah melewati ambang 95% ({cur:.0f}%)."
            summary_en = f"{label_en} already exceeded 95% ({cur:.0f}%)."
        elif days is not None and days <= 180:
            summary_id = f"Tren +{slope:.2f}%/hari — diprediksi menyentuh 95% dalam ±{days} hari."
            summary_en = f"Trend +{slope:.2f}%/day — projected to hit 95% in ~{days} days."
        else:
            summary_id = f"Pertumbuhan {label_id} stabil (+{slope:.2f}%/hari)."
            summary_en = f"{label_en} growth is stable (+{slope:.2f}%/day)."

        out.append({
            "metric": metric_key,
            "currentPct": round(cur, 1),
            "slopePerDay": slope,
            "daysUntil95": days,
            "status": status,
            "summary": {"id": summary_id, "en": summary_en},
        })
    return out
