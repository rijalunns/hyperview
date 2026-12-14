use crate::db::row_to_channel;
use crate::state::AppState;
use lettre::message::{header::ContentType, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

fn load_channel(state: &AppState, ctype: &str) -> Option<Value> {
    let conn = state.conn().ok()?;
    conn.query_row(
        "SELECT id, type, enabled, available, config, events FROM notification_channels WHERE type = ?1 LIMIT 1",
        params![ctype],
        row_to_channel,
    )
    .ok()
}

pub async fn send_telegram_message(state: &AppState, text: &str) -> (bool, String) {
    let Some(ch) = load_channel(state, "telegram") else {
        return (false, "Telegram channel disabled".to_string());
    };
    if !ch["enabled"].as_bool().unwrap_or(false) {
        return (false, "Telegram channel disabled".to_string());
    }
    let token = ch["config"]["botToken"].as_str().unwrap_or("").trim();
    let chat_id = ch["config"]["chatId"].as_str().unwrap_or("").trim();
    if token.is_empty() || chat_id.is_empty() || token.contains("...") || chat_id == "123456789" {
        return (
            false,
            "Telegram demo config (set real botToken & chatId)".to_string(),
        );
    }
    let url = format!("https://api.telegram.org/bot{token}/sendMessage");
    match state
        .http
        .post(&url)
        .timeout(Duration::from_secs(10))
        .json(&json!({ "chat_id": chat_id, "text": text, "parse_mode": "HTML" }))
        .send()
        .await
    {
        Ok(res) if res.status().is_success() => (true, "Sent".to_string()),
        Ok(res) => (false, format!("Telegram HTTP {}", res.status())),
        Err(e) => (false, e.to_string()),
    }
}

pub async fn send_discord_message(
    state: &AppState,
    title: &str,
    message: &str,
    severity: &str,
) -> (bool, String) {
    let Some(ch) = load_channel(state, "discord") else {
        return (false, "Discord channel disabled".to_string());
    };
    if !ch["enabled"].as_bool().unwrap_or(false) {
        return (false, "Discord channel disabled".to_string());
    }
    let webhook_url = ch["config"]["webhookUrl"].as_str().unwrap_or("").trim();
    if !webhook_url.starts_with("http://") && !webhook_url.starts_with("https://") {
        return (false, "Invalid or empty Discord Webhook URL".to_string());
    }
    let username = ch["config"]["username"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("HyperView Alerts");
    let color: u32 = match severity {
        "critical" => 0xC25555,
        "warning" => 0xC58B3B,
        "resolved" => 0x4D8B7D,
        _ => 0x4F7CAC,
    };
    let title_trunc: String = title.chars().take(256).collect();
    let msg_trunc: String = message.chars().take(4000).collect();

    let payload = json!({
        "username": username,
        "embeds": [{
            "title": title_trunc,
            "description": msg_trunc,
            "color": color,
            "footer": { "text": "HyperView Monitoring" }
        }]
    });

    match state
        .http
        .post(webhook_url)
        .timeout(Duration::from_secs(10))
        .json(&payload)
        .send()
        .await
    {
        Ok(res) if res.status().is_success() => (true, "Sent to Discord".to_string()),
        Ok(res) => (false, format!("Discord HTTP {}", res.status())),
        Err(e) => (false, e.to_string()),
    }
}

pub async fn send_email_message(
    state: &AppState,
    subject: &str,
    body_text: &str,
    body_html: Option<&str>,
) -> (bool, String) {
    let Some(ch) = load_channel(state, "email") else {
        return (false, "Gmail/Email channel disabled".to_string());
    };
    if !ch["enabled"].as_bool().unwrap_or(false) {
        return (false, "Gmail/Email channel disabled".to_string());
    }
    let cfg = &ch["config"];
    let smtp_host = cfg["smtpHost"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("smtp.gmail.com");
    let smtp_port: u16 = cfg["smtpPort"]
        .as_str()
        .and_then(|s| s.trim().parse::<u16>().ok())
        .or_else(|| cfg["smtpPort"].as_u64().map(|n| n as u16))
        .unwrap_or(587);
    let username = cfg["username"].as_str().unwrap_or("").trim();
    let app_password = cfg["appPassword"].as_str().unwrap_or("").trim().replace(' ', "");
    let to_email = cfg["toEmail"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(username);

    if username.is_empty() || app_password.is_empty() {
        return (false, "Gmail address and App Password are required".to_string());
    }

    let Ok(from_mbox) = username.parse::<Mailbox>() else {
        return (false, format!("Invalid sender email: {username}"));
    };
    let Ok(to_mbox) = to_email.parse::<Mailbox>() else {
        return (false, format!("Invalid recipient email: {to_email}"));
    };

    let builder = Message::builder().from(from_mbox).to(to_mbox).subject(subject);
    let email_res = if let Some(html) = body_html {
        builder.multipart(
            MultiPart::alternative()
                .singlepart(SinglePart::plain(body_text.to_string()))
                .singlepart(
                    SinglePart::builder()
                        .header(ContentType::TEXT_HTML)
                        .body(html.to_string()),
                ),
        )
    } else {
        builder.body(body_text.to_string())
    };
    let Ok(email) = email_res else {
        return (false, "Failed to construct email message".to_string());
    };

    let creds = Credentials::new(username.to_string(), app_password);
    let mailer_res = if smtp_port == 465 {
        AsyncSmtpTransport::<Tokio1Executor>::relay(smtp_host)
            .map(|b| b.port(465).credentials(creds).build())
    } else {
        AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(smtp_host)
            .map(|b| b.port(smtp_port).credentials(creds).build())
    };

    let mailer = match mailer_res {
        Ok(m) => m,
        Err(e) => return (false, format!("SMTP setup error: {e}")),
    };

    match mailer.send(email).await {
        Ok(_) => (true, format!("Sent to {to_email}")),
        Err(e) => (false, e.to_string()),
    }
}

pub async fn send_whatsapp_message(
    state: &AppState,
    title: &str,
    message: &str,
) -> (bool, String) {
    let Some(ch) = load_channel(state, "whatsapp") else {
        return (false, "WhatsApp channel disabled".to_string());
    };
    if !ch["enabled"].as_bool().unwrap_or(false) {
        return (false, "WhatsApp channel disabled".to_string());
    }
    let cfg = &ch["config"];
    let provider = cfg["provider"]
        .as_str()
        .unwrap_or("fonnte")
        .trim()
        .to_lowercase();
    let phone: String = cfg["phone"]
        .as_str()
        .unwrap_or("")
        .trim()
        .replace(' ', "")
        .trim_start_matches('+')
        .to_string();
    let token = cfg["apiToken"].as_str().unwrap_or("").trim();
    let api_url = cfg["apiUrl"].as_str().unwrap_or("").trim();
    let session_name = cfg["session"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("default");

    if phone.is_empty() {
        return (false, "Destination WhatsApp number is required".to_string());
    }

    let full_text = format!("*{title}*\n{message}");
    match provider.as_str() {
        "fonnte" => {
            if token.is_empty() {
                return (false, "Fonnte API Token is required".to_string());
            }
            match state
                .http
                .post("https://api.fonnte.com/send")
                .timeout(Duration::from_secs(12))
                .header("Authorization", token)
                .form(&[("target", phone.as_str()), ("message", full_text.as_str())])
                .send()
                .await
            {
                Ok(res) if res.status().is_success() => {
                    if let Ok(v) = res.json::<Value>().await {
                        if v.get("status").and_then(|s| s.as_bool()) == Some(false) {
                            return (
                                false,
                                v.get("reason")
                                    .and_then(|r| r.as_str())
                                    .unwrap_or("Fonnte rejected message")
                                    .to_string(),
                            );
                        }
                    }
                    (true, "Sent via WhatsApp (fonnte)".to_string())
                }
                Ok(res) => (false, format!("Fonnte HTTP {}", res.status())),
                Err(e) => (false, e.to_string()),
            }
        }
        "waha" => {
            let base = if api_url.is_empty() {
                "http://localhost:3000"
            } else {
                api_url.trim_end_matches('/')
            };
            let chat_id = if phone.contains('@') {
                phone
            } else {
                format!("{phone}@c.us")
            };
            let mut req = state
                .http
                .post(format!("{base}/api/sendText"))
                .timeout(Duration::from_secs(12))
                .json(&json!({ "session": session_name, "chatId": chat_id, "text": full_text }));
            if !token.is_empty() {
                req = req.header("X-Api-Key", token);
            }
            match req.send().await {
                Ok(res) if res.status().is_success() => (true, "Sent via WhatsApp (waha)".to_string()),
                Ok(res) => (false, format!("WAHA HTTP {}", res.status())),
                Err(e) => (false, e.to_string()),
            }
        }
        "callmebot" => {
            if token.is_empty() {
                return (false, "CallMeBot API Key is required".to_string());
            }
            match state
                .http
                .get("https://api.callmebot.com/whatsapp.php")
                .timeout(Duration::from_secs(12))
                .query(&[
                    ("phone", phone.as_str()),
                    ("text", full_text.as_str()),
                    ("apikey", token),
                ])
                .send()
                .await
            {
                Ok(res) if res.status().is_success() => {
                    (true, "Sent via WhatsApp (callmebot)".to_string())
                }
                Ok(res) => (false, format!("CallMeBot HTTP {}", res.status())),
                Err(e) => (false, e.to_string()),
            }
        }
        "webhook" => {
            if !api_url.starts_with("http://") && !api_url.starts_with("https://") {
                return (
                    false,
                    "WhatsApp Webhook URL must start with http:// or https://".to_string(),
                );
            }
            let mut req = state
                .http
                .post(api_url)
                .timeout(Duration::from_secs(12))
                .json(&json!({ "to": phone, "title": title, "message": message, "text": full_text }));
            if !token.is_empty() {
                req = req.header("Authorization", format!("Bearer {token}"));
            }
            match req.send().await {
                Ok(res) if res.status().is_success() => {
                    (true, "Sent via WhatsApp (webhook)".to_string())
                }
                Ok(res) => (false, format!("WhatsApp Webhook HTTP {}", res.status())),
                Err(e) => (false, e.to_string()),
            }
        }
        _ => (false, format!("Unsupported WhatsApp provider: {provider}")),
    }
}

pub async fn dispatch_alert_notifications(
    state: &AppState,
    event: &str,
    title: &str,
    message: &str,
    html: Option<&str>,
    severity: &str,
) -> HashMap<String, Value> {
    let channels: Vec<Value> = {
        let Ok(conn) = state.conn() else {
            return HashMap::new();
        };
        crate::db::query_all_json(
            &conn,
            "SELECT id, type, enabled, available, config, events FROM notification_channels WHERE enabled = 1 AND available = 1",
            row_to_channel,
        )
        .unwrap_or_default()
    };

    let mut results = HashMap::new();
    let tg_text = html
        .map(ToString::to_string)
        .unwrap_or_else(|| format!("<b>{title}</b>\n{message}"));
    let email_html = format!(
        "<div style='font-family:sans-serif;line-height:1.5'><h3>{title}</h3><pre style='font-family:monospace;white-space:pre-wrap'>{message}</pre></div>"
    );

    for ch in channels {
        let ctype = ch["type"].as_str().unwrap_or("");
        let events: Vec<&str> = ch["events"]
            .as_array()
            .map(|a| a.iter().filter_map(|v| v.as_str()).collect())
            .unwrap_or_default();
        if !events.is_empty() && !events.contains(&event) {
            continue;
        }
        let (ok, detail) = match ctype {
            "telegram" => send_telegram_message(state, &tg_text).await,
            "discord" => send_discord_message(state, title, message, severity).await,
            "email" => {
                send_email_message(
                    state,
                    &format!("[HyperView] {title}"),
                    message,
                    Some(&email_html),
                )
                .await
            }
            "whatsapp" => send_whatsapp_message(state, title, message).await,
            _ => continue,
        };
        results.insert(ctype.to_string(), json!({ "ok": ok, "detail": detail }));
    }
    results
}
