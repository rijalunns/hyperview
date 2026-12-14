import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from cryptography.fernet import Fernet, InvalidToken


def _master_secret() -> str:
    return os.getenv("MASTER_KEY", "").strip() or "hyperview-dev-master-key-change-in-prod"


def _get_fernet() -> Fernet:
    raw = _master_secret()
    digest = hashlib.sha256(raw.encode("utf-8")).digest()
    key = base64.urlsafe_b64encode(digest)
    return Fernet(key)


def encrypt_secret(plain: str) -> str:
    if not plain:
        return ""
    return _get_fernet().encrypt(plain.encode("utf-8")).decode("utf-8")


def decrypt_secret(cipher: str) -> str:
    if not plain_like(cipher):
        return ""
    try:
        return _get_fernet().decrypt(cipher.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return ""


def plain_like(val: str | None) -> bool:
    return bool(val and val.strip())


def mask_secret(plain: str) -> str:
    s = plain.strip()
    if not s:
        return "sk-...demo"
    if len(s) <= 8:
        return f"{s[:2]}...{s[-2:]}"
    return f"{s[:5]}...{s[-4:]}"


# ---------------------------------------------------------------------------
# Password Hashing & JWT Auth (Stdlib Only)
# ---------------------------------------------------------------------------
def hash_password(plain: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", plain.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
    return f"pbkdf2${salt}${dk}"


def verify_password(plain: str, stored: str) -> bool:
    try:
        scheme, salt, expected = stored.split("$", 2)
        if scheme != "pbkdf2":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", plain.encode("utf-8"), salt.encode("utf-8"), 120_000).hex()
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(data: str) -> bytes:
    pad = "=" * ((4 - len(data) % 4) % 4)
    return base64.urlsafe_b64decode((data + pad).encode("ascii"))


def create_auth_token(username: str, role: str = "admin", ttl_sec: int = 7 * 86400) -> str:
    header = _b64u_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    now_ts = int(time.time())
    payload = _b64u_encode(
        json.dumps(
            {"sub": username, "role": role, "iat": now_ts, "exp": now_ts + ttl_sec},
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(_master_secret().encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64u_encode(sig)}"


def verify_auth_token(token: str) -> dict | None:
    try:
        parts = token.strip().split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(_master_secret().encode("utf-8"), signing_input, hashlib.sha256).digest()
        actual_sig = _b64u_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
        claims = json.loads(_b64u_decode(payload_b64).decode("utf-8"))
        if int(claims.get("exp", 0)) < int(time.time()):
            return None
        return claims
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Notification Channel Secret Encryption
# ---------------------------------------------------------------------------
CHANNEL_SECRET_KEYS = ("botToken", "appPassword", "apiToken", "webhookUrl")


def encrypt_channel_config(cfg: dict | None) -> dict:
    out = dict(cfg or {})
    for k in CHANNEL_SECRET_KEYS:
        val = out.get(k)
        if isinstance(val, str):
            s = val.strip()
            if s and not s.startswith("enc:") and "..." not in s:
                out[k] = f"enc:{encrypt_secret(s)}"
    return out


def decrypt_channel_config(cfg: dict | None) -> dict:
    out = dict(cfg or {})
    for k in CHANNEL_SECRET_KEYS:
        val = out.get(k)
        if isinstance(val, str) and val.startswith("enc:"):
            dec = decrypt_secret(val[4:])
            out[k] = dec
    return out
