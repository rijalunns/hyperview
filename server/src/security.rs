use base64::{
    engine::general_purpose::{URL_SAFE, URL_SAFE_NO_PAD},
    Engine as _,
};
use chrono::Utc;
use fernet::Fernet;
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::env;

type HmacSha256 = Hmac<Sha256>;

const CHANNEL_SECRET_KEYS: [&str; 4] = ["botToken", "appPassword", "apiToken", "webhookUrl"];

pub fn master_secret() -> String {
    let val = env::var("MASTER_KEY").unwrap_or_default();
    let trimmed = val.trim();
    if trimmed.is_empty() {
        "hyperview-dev-master-key-change-in-prod".to_string()
    } else {
        trimmed.to_string()
    }
}

fn get_fernet() -> Option<Fernet> {
    let digest = Sha256::digest(master_secret().as_bytes());
    let key = URL_SAFE.encode(digest);
    Fernet::new(&key)
}

pub fn encrypt_secret(plain: &str) -> String {
    if plain.is_empty() {
        return String::new();
    }
    get_fernet()
        .map(|f| f.encrypt(plain.as_bytes()))
        .unwrap_or_default()
}

pub fn decrypt_secret(cipher: &str) -> String {
    if cipher.trim().is_empty() {
        return String::new();
    }
    let Some(f) = get_fernet() else {
        return String::new();
    };
    f.decrypt(cipher)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .unwrap_or_default()
}

pub fn mask_secret(plain: &str) -> String {
    let s = plain.trim();
    if s.is_empty() {
        return "sk-...demo".to_string();
    }
    let chars: Vec<char> = s.chars().collect();
    if chars.len() <= 8 {
        let head: String = chars.iter().take(2).collect();
        let tail: String = chars[chars.len().saturating_sub(2)..].iter().collect();
        return format!("{head}...{tail}");
    }
    let head: String = chars.iter().take(5).collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}...{tail}")
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn hash_password(plain: &str) -> String {
    let mut salt_bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt_bytes);
    let salt_hex = hex::encode(salt_bytes);
    let mut dk = [0u8; 32];
    pbkdf2_hmac::<Sha256>(plain.as_bytes(), salt_hex.as_bytes(), 120_000, &mut dk);
    format!("pbkdf2${salt_hex}${}", hex::encode(dk))
}

pub fn verify_password(plain: &str, stored: &str) -> bool {
    let parts: Vec<&str> = stored.splitn(3, '$').collect();
    if parts.len() != 3 || parts[0] != "pbkdf2" {
        return false;
    }
    let salt = parts[1];
    let expected = parts[2];
    let mut dk = [0u8; 32];
    pbkdf2_hmac::<Sha256>(plain.as_bytes(), salt.as_bytes(), 120_000, &mut dk);
    let dk_hex = hex::encode(dk);
    constant_time_eq(dk_hex.as_bytes(), expected.as_bytes())
}

pub fn create_auth_token(username: &str, role: &str, ttl_sec: i64) -> String {
    let header_raw = r#"{"alg":"HS256","typ":"JWT"}"#;
    let header = URL_SAFE_NO_PAD.encode(header_raw.as_bytes());
    let now_ts = Utc::now().timestamp();
    let payload_val = json!({
        "sub": username,
        "role": role,
        "iat": now_ts,
        "exp": now_ts + ttl_sec,
    });
    let payload_json = serde_json::to_string(&payload_val).unwrap_or_else(|_| "{}".to_string());
    let payload = URL_SAFE_NO_PAD.encode(payload_json.as_bytes());
    let signing_input = format!("{header}.{payload}");
    let mut mac =
        HmacSha256::new_from_slice(master_secret().as_bytes()).expect("HMAC accepts any key size");
    mac.update(signing_input.as_bytes());
    let sig = mac.finalize().into_bytes();
    format!("{signing_input}.{}", URL_SAFE_NO_PAD.encode(sig))
}

pub fn verify_auth_token(token: &str) -> Option<Value> {
    let parts: Vec<&str> = token.trim().split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let signing_input = format!("{}.{}", parts[0], parts[1]);
    let actual_sig = URL_SAFE_NO_PAD.decode(parts[2]).ok()?;
    let mut mac = HmacSha256::new_from_slice(master_secret().as_bytes()).ok()?;
    mac.update(signing_input.as_bytes());
    mac.verify_slice(&actual_sig).ok()?;

    let payload_bytes = URL_SAFE_NO_PAD.decode(parts[1]).ok()?;
    let claims: Value = serde_json::from_slice(&payload_bytes).ok()?;
    let exp = claims.get("exp").and_then(|v| v.as_i64()).unwrap_or(0);
    if exp < Utc::now().timestamp() {
        return None;
    }
    Some(claims)
}

pub fn encrypt_channel_config(cfg: &Value) -> Value {
    let mut map = cfg.as_object().cloned().unwrap_or_default();
    for key in CHANNEL_SECRET_KEYS {
        if let Some(val) = map.get(key).and_then(|v| v.as_str()) {
            let s = val.trim();
            if !s.is_empty() && !s.starts_with("enc:") && !s.contains("...") {
                map.insert(key.to_string(), Value::String(format!("enc:{}", encrypt_secret(s))));
            }
        }
    }
    Value::Object(map)
}

pub fn decrypt_channel_config(cfg: &Value) -> Value {
    let mut map = cfg.as_object().cloned().unwrap_or_default();
    for key in CHANNEL_SECRET_KEYS {
        if let Some(val) = map.get(key).and_then(|v| v.as_str()) {
            if let Some(rest) = val.strip_prefix("enc:") {
                let dec = decrypt_secret(rest);
                map.insert(key.to_string(), Value::String(dec));
            }
        }
    }
    Value::Object(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fernet_and_channel_config_roundtrip() {
        let enc = encrypt_secret("sk-test-secret-1234");
        assert!(!enc.is_empty());
        assert_eq!(decrypt_secret(&enc), "sk-test-secret-1234");

        let cfg = json!({"botToken": "12345:ABCdef", "chatId": "999"});
        let enc_cfg = encrypt_channel_config(&cfg);
        assert!(enc_cfg["botToken"].as_str().unwrap().starts_with("enc:"));
        let dec_cfg = decrypt_channel_config(&enc_cfg);
        assert_eq!(dec_cfg["botToken"], "12345:ABCdef");
        assert_eq!(dec_cfg["chatId"], "999");
    }

    #[test]
    fn password_hash_and_jwt_work() {
        let hashed = hash_password("hyperview");
        assert!(verify_password("hyperview", &hashed));
        assert!(!verify_password("wrong", &hashed));

        let tok = create_auth_token("admin", "admin", 3600);
        let claims = verify_auth_token(&tok).expect("valid token");
        assert_eq!(claims["sub"], "admin");
        assert_eq!(claims["role"], "admin");
    }

    #[test]
    fn masks_secret_like_python() {
        assert_eq!(mask_secret(""), "sk-...demo");
        assert_eq!(mask_secret("abcd1234"), "ab...34");
        assert_eq!(mask_secret("sk-1234567890abcd"), "sk-12...abcd");
    }
}
