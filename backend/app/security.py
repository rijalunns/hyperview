import base64
import hashlib
import os
from cryptography.fernet import Fernet, InvalidToken


def _get_fernet() -> Fernet:
    raw = os.getenv("MASTER_KEY", "").strip() or "hyperview-dev-master-key-change-in-prod"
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
