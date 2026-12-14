use crate::ai::run_ai_agent;
use crate::db::{
    row_to_channel, row_to_chat_session, row_to_policy, row_to_provider_public, PROVIDER_SELECT,
};
use crate::notifications::{
    send_discord_message, send_email_message, send_telegram_message, send_whatsapp_message,
};
use crate::security::{decrypt_secret, encrypt_channel_config, encrypt_secret, mask_secret};
use crate::services::append_audit;
use crate::state::{now_iso, short_hex, truncate_chars, ApiError, AppState};
use axum::{
    extract::{Path, State},
    routing::{delete, patch, post},
    Json, Router,
};
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/providers", post(add_provider))
        .route("/api/providers/:prov_id", patch(update_provider).delete(delete_provider))
        .route("/api/providers/fetch-models", post(fetch_provider_models))
        .route("/api/providers/:prov_id/default", post(set_default_provider))
        .route("/api/providers/:prov_id/test", post(test_provider))
        .route("/api/notifications/:channel_id", patch(update_channel))
        .route("/api/notifications/telegram/test", post(test_telegram))
        .route("/api/notifications/:channel_id/test", post(test_notification_channel))
        .route("/api/policy", patch(update_policy))
        .route("/api/chat/sessions", post(create_chat_session))
        .route("/api/chat/sessions/:session_id", delete(delete_chat_session))
        .route("/api/chat/sessions/:session_id/message", post(send_chat_message))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderBody {
    name: String,
    #[serde(rename = "type")]
    ptype: String,
    base_url: String,
    model: String,
    #[serde(default)]
    api_key: String,
    #[serde(default = "def_both")]
    role: String,
    #[serde(default)]
    is_default: bool,
}
fn def_both() -> String { "both".to_string() }

async fn add_provider(
    State(state): State<AppState>,
    Json(body): Json<ProviderBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    if body.is_default {
        conn.execute("UPDATE ai_providers SET isDefault = 0", [])?;
    }
    let clean_key = body.api_key.trim();
    let enc = if clean_key.is_empty() { String::new() } else { encrypt_secret(clean_key) };
    let masked = mask_secret(clean_key);
    let id = format!("prov-{}", short_hex(6));

    conn.execute(
        "INSERT INTO ai_providers (id, name, type, baseUrl, model, apiKeyEncrypted, apiKeyMasked, role, supportsTools, isDefault, status, tokensToday, costTodayUsd)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, ?9, 'untested', 0, 0.0)",
        params![
            id, body.name, body.ptype, body.base_url, body.model,
            enc, masked, body.role, body.is_default
        ],
    )?;

    append_audit(
        &conn, "admin", "admin", "provider.create", &body.name, None,
        json!({
            "id": format!("Menambahkan provider LLM {} ({})", body.name, body.model),
            "en": format!("Added LLM provider {} ({})", body.name, body.model)
        }),
        Some("192.168.1.10"),
    );

    let sql = format!("{PROVIDER_SELECT} WHERE id = ?1");
    let row = conn.query_row(&sql, params![id], row_to_provider_public)?;
    Ok(Json(row))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderPatchBody {
    name: Option<String>,
    #[serde(rename = "type")]
    ptype: Option<String>,
    base_url: Option<String>,
    model: Option<String>,
    api_key: Option<String>,
    role: Option<String>,
    is_default: Option<bool>,
}

async fn update_provider(
    State(state): State<AppState>,
    Path(prov_id): Path<String>,
    Json(body): Json<ProviderPatchBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let sql = format!("{PROVIDER_SELECT} WHERE id = ?1");
    let cur = conn
        .query_row(&sql, params![prov_id], row_to_provider_public)
        .optional()?
        .ok_or_else(|| ApiError::not_found("Provider not found"))?;

    if body.is_default == Some(true) {
        conn.execute("UPDATE ai_providers SET isDefault = 0", [])?;
    }
    let is_def = body.is_default.unwrap_or_else(|| cur["isDefault"].as_bool().unwrap_or(false));
    let name = body.name.unwrap_or_else(|| cur["name"].as_str().unwrap_or("").to_string());
    let ptype = body.ptype.unwrap_or_else(|| cur["type"].as_str().unwrap_or("").to_string());
    let base_url = body.base_url.unwrap_or_else(|| cur["baseUrl"].as_str().unwrap_or("").to_string());
    let model = body.model.unwrap_or_else(|| cur["model"].as_str().unwrap_or("").to_string());
    let role = body.role.unwrap_or_else(|| cur["role"].as_str().unwrap_or("both").to_string());

    if let Some(new_key) = body.api_key.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let enc = encrypt_secret(new_key);
        let masked = mask_secret(new_key);
        conn.execute(
            "UPDATE ai_providers SET name = ?1, type = ?2, baseUrl = ?3, model = ?4, role = ?5, isDefault = ?6, apiKeyEncrypted = ?7, apiKeyMasked = ?8, status = 'untested' WHERE id = ?9",
            params![name, ptype, base_url, model, role, is_def, enc, masked, prov_id],
        )?;
    } else {
        conn.execute(
            "UPDATE ai_providers SET name = ?1, type = ?2, baseUrl = ?3, model = ?4, role = ?5, isDefault = ?6 WHERE id = ?7",
            params![name, ptype, base_url, model, role, is_def, prov_id],
        )?;
    }

    append_audit(
        &conn, "admin", "admin", "provider.update", &name, None,
        json!({
            "id": format!("Memperbarui provider LLM {name} ({model})"),
            "en": format!("Updated LLM provider {name} ({model})")
        }),
        Some("192.168.1.10"),
    );

    let updated = conn.query_row(&sql, params![prov_id], row_to_provider_public)?;
    Ok(Json(updated))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FetchModelsBody {
    base_url: String,
    #[serde(default)]
    api_key: String,
    provider_id: Option<String>,
}

async fn fetch_provider_models(
    State(state): State<AppState>,
    Json(body): Json<FetchModelsBody>,
) -> Result<Json<Value>, ApiError> {
    let mut key = body.api_key.trim().to_string();
    if key.is_empty() {
        if let Some(ref pid) = body.provider_id {
            let conn = state.conn()?;
            if let Ok(Some(enc)) = conn
                .query_row("SELECT apiKeyEncrypted FROM ai_providers WHERE id = ?1", params![pid], |r| r.get::<_, String>(0))
                .optional()
            {
                if !enc.is_empty() {
                    key = decrypt_secret(&enc);
                }
            }
        }
    }

    let url = format!("{}/models", body.base_url.trim_end_matches('/'));
    let mut req = state.http.get(&url).timeout(Duration::from_secs(10));
    if !key.is_empty() && !key.ends_with("demo") {
        req = req.header("Authorization", format!("Bearer {key}"));
    }
    let res = req.send().await.map_err(|e| ApiError::bad_gateway(format!("Failed to fetch models: {e}")))?;
    if !res.status().is_success() {
        return Err(ApiError::bad_gateway(format!("Failed to fetch models: HTTP {}", res.status())));
    }
    let data: Value = res.json().await.map_err(|e| ApiError::bad_gateway(format!("Failed to fetch models: {e}")))?;
    let raw_items = data.get("data").or_else(|| data.get("models")).and_then(|v| v.as_array());
    let mut models = BTreeSet::new();
    if let Some(items) = raw_items {
        for item in items {
            if let Some(id) = item.get("id").or_else(|| item.get("name")).and_then(|v| v.as_str()) {
                let s = id.trim();
                if !s.is_empty() {
                    models.insert(s.to_string());
                }
            } else if let Some(s) = item.as_str() {
                let st = s.trim();
                if !st.is_empty() {
                    models.insert(st.to_string());
                }
            }
        }
    }
    let unique_sorted: Vec<String> = models.into_iter().take(150).collect();
    Ok(Json(json!({ "models": unique_sorted })))
}

async fn set_default_provider(
    State(state): State<AppState>,
    Path(prov_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    conn.execute("UPDATE ai_providers SET isDefault = 0", [])?;
    let changed = conn.execute("UPDATE ai_providers SET isDefault = 1 WHERE id = ?1", params![prov_id])?;
    if changed == 0 {
        return Err(ApiError::not_found("Provider not found"));
    }
    let sql = format!("{PROVIDER_SELECT} WHERE id = ?1");
    Ok(Json(conn.query_row(&sql, params![prov_id], row_to_provider_public)?))
}

async fn test_provider(
    State(state): State<AppState>,
    Path(prov_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let (base_url, model, key) = {
        let conn = state.conn()?;
        let row: Option<(String, String, Option<String>)> = conn
            .query_row(
                "SELECT baseUrl, model, apiKeyEncrypted FROM ai_providers WHERE id = ?1",
                params![prov_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?;
        let Some((base_url, model, enc_opt)) = row else {
            return Err(ApiError::not_found("Provider not found"));
        };
        let key = enc_opt.map(|e| decrypt_secret(&e)).unwrap_or_default();
        (base_url, model, key)
    };

    if key.is_empty() || key.starts_with("sk-...demo") || key.starts_with("sk-or-...demo") {
        let conn = state.conn()?;
        conn.execute("UPDATE ai_providers SET status = 'ok' WHERE id = ?1", params![prov_id])?;
        return Ok(Json(json!({ "ok": true, "latencyMs": 185, "supportsTools": true, "mode": "demo" })));
    }

    let t0 = Instant::now();
    let endpoint = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let res = state
        .http
        .post(&endpoint)
        .timeout(Duration::from_secs(15))
        .header("Authorization", format!("Bearer {key}"))
        .json(&json!({
            "model": model,
            "messages": [{"role": "user", "content": "ping"}],
            "max_tokens": 5,
            "stream": false
        }))
        .send()
        .await;

    let conn = state.conn()?;
    match res {
        Ok(r) if r.status().is_success() => {
            let latency = t0.elapsed().as_millis() as i64;
            conn.execute("UPDATE ai_providers SET status = 'ok' WHERE id = ?1", params![prov_id])?;
            Ok(Json(json!({ "ok": true, "latencyMs": latency, "supportsTools": true, "mode": "live" })))
        }
        Ok(r) => {
            conn.execute("UPDATE ai_providers SET status = 'error' WHERE id = ?1", params![prov_id])?;
            Err(ApiError::bad_gateway(format!("Provider test failed: HTTP {}", r.status())))
        }
        Err(e) => {
            conn.execute("UPDATE ai_providers SET status = 'error' WHERE id = ?1", params![prov_id])?;
            Err(ApiError::bad_gateway(format!("Provider test failed: {e}")))
        }
    }
}

async fn delete_provider(
    State(state): State<AppState>,
    Path(prov_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    conn.execute("DELETE FROM ai_providers WHERE id = ?1", params![prov_id])?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct ChannelPatchBody {
    enabled: Option<bool>,
    config: Option<Value>,
    events: Option<Vec<String>>,
}

async fn update_channel(
    State(state): State<AppState>,
    Path(channel_id): Path<String>,
    Json(body): Json<ChannelPatchBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let cur = conn
        .query_row(
            "SELECT id, type, enabled, available, config, events FROM notification_channels WHERE id = ?1",
            params![channel_id],
            row_to_channel,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Channel not found"))?;

    let enabled = body.enabled.unwrap_or_else(|| cur["enabled"].as_bool().unwrap_or(false));
    let events_val = body.events.map(|e| json!(e)).unwrap_or_else(|| cur["events"].clone());
    let cfg_enc = match body.config {
        Some(c) => encrypt_channel_config(&c),
        None => encrypt_channel_config(&cur["config"]),
    };

    conn.execute(
        "UPDATE notification_channels SET enabled = ?1, config = ?2, events = ?3 WHERE id = ?4",
        params![enabled, cfg_enc.to_string(), events_val.to_string(), channel_id],
    )?;

    let updated = conn.query_row(
        "SELECT id, type, enabled, available, config, events FROM notification_channels WHERE id = ?1",
        params![channel_id],
        row_to_channel,
    )?;
    Ok(Json(updated))
}

async fn test_telegram(State(state): State<AppState>) -> Json<Value> {
    let (ok, msg) = send_telegram_message(&state, "✅ <b>HyperView</b>: Tes notifikasi Telegram berhasil terhubung!").await;
    Json(json!({ "ok": ok, "detail": msg }))
}

async fn test_notification_channel(
    State(state): State<AppState>,
    Path(channel_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let ch = {
        let conn = state.conn()?;
        conn.query_row(
            "SELECT id, type, enabled, available, config, events FROM notification_channels WHERE id = ?1 OR type = ?1 LIMIT 1",
            params![channel_id],
            row_to_channel,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Notification channel not found"))?
    };

    let ctype = ch["type"].as_str().unwrap_or("");
    if !ch["enabled"].as_bool().unwrap_or(false) {
        return Ok(Json(json!({
            "ok": false,
            "detail": format!("Channel {ctype} is disabled — enable toggle first"),
            "channel": ctype
        })));
    }

    let (ok, detail) = match ctype {
        "telegram" => send_telegram_message(&state, "✅ <b>HyperView</b>: Tes notifikasi Telegram berhasil terhubung!").await,
        "discord" => send_discord_message(&state, "HyperView Test Alert", "Tes notifikasi Discord Webhook dari HyperView berhasil terhubung.", "resolved").await,
        "email" => send_email_message(
            &state,
            "[HyperView] Tes Notifikasi Gmail / SMTP",
            "Tes notifikasi Gmail SMTP dari HyperView berhasil terhubung.",
            Some("<p><strong>HyperView</strong>: Tes notifikasi Gmail SMTP berhasil terhubung.</p>"),
        ).await,
        "whatsapp" => send_whatsapp_message(&state, "HyperView Test Alert", "Tes notifikasi WhatsApp dari HyperView berhasil terhubung.").await,
        _ => (false, format!("Unsupported channel type: {ctype}")),
    };

    if let Ok(conn) = state.conn() {
        append_audit(
            &conn, "admin", "admin", "notification.test", ctype,
            Some(if ok { "ALLOW" } else { "DENY" }),
            json!({ "id": format!("Tes notifikasi {ctype}: {detail}"), "en": format!("Test notification {ctype}: {detail}") }),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(json!({ "ok": ok, "detail": detail, "channel": ctype })))
}

async fn update_policy(
    State(state): State<AppState>,
    Json(patch): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let mut cur = conn
        .query_row(
            "SELECT id, globalMode, envModes, supervisedMatrix, rateLimitPerHour, circuitBreakerFailures, maintenanceWindow, autoSnapshotBeforeHigh, hardDeny, killSwitch FROM policy_settings WHERE id = 'global'",
            [],
            row_to_policy,
        )
        .optional()?
        .ok_or_else(|| ApiError::not_found("Policy not found"))?;

    if let (Some(cur_map), Some(patch_map)) = (cur.as_object_mut(), patch.as_object()) {
        for (k, v) in patch_map {
            if k != "id" && cur_map.contains_key(k) {
                cur_map.insert(k.clone(), v.clone());
            }
        }
    }

    conn.execute(
        "UPDATE policy_settings SET globalMode = ?1, envModes = ?2, supervisedMatrix = ?3, rateLimitPerHour = ?4, circuitBreakerFailures = ?5, maintenanceWindow = ?6, autoSnapshotBeforeHigh = ?7, hardDeny = ?8, killSwitch = ?9 WHERE id = 'global'",
        params![
            cur["globalMode"].as_str().unwrap_or("supervised"),
            cur["envModes"].to_string(),
            cur["supervisedMatrix"].to_string(),
            cur["rateLimitPerHour"].as_i64().unwrap_or(10),
            cur["circuitBreakerFailures"].as_i64().unwrap_or(2),
            cur["maintenanceWindow"].to_string(),
            cur["autoSnapshotBeforeHigh"].as_bool().unwrap_or(true),
            cur["hardDeny"].to_string(),
            cur["killSwitch"].as_bool().unwrap_or(false),
        ],
    )?;

    if let Some(ks) = patch.get("killSwitch").and_then(|v| v.as_bool()) {
        append_audit(
            &conn, "admin", "admin", "policy.kill_switch", "global",
            Some(if ks { "DENY" } else { "ALLOW" }),
            json!({
                "id": if ks { "Kill Switch AI DIAKTIFKAN" } else { "Kill Switch AI dinonaktifkan" },
                "en": if ks { "AI Kill Switch ACTIVATED" } else { "AI Kill Switch disabled" }
            }),
            Some("192.168.1.10"),
        );
    } else if patch.get("globalMode").is_some() || patch.get("envModes").is_some() || patch.get("supervisedMatrix").is_some() {
        append_audit(
            &conn, "admin", "admin", "policy.update", "global", None,
            json!({ "id": "Kebijakan otonomi AI diperbarui", "en": "AI autonomy policy updated" }),
            Some("192.168.1.10"),
        );
    }
    Ok(Json(cur))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateSessionBody {
    target_server_id: Option<String>,
    #[serde(default = "def_title")]
    title: String,
}
fn def_title() -> String { "HyperView Ops".to_string() }

async fn create_chat_session(
    State(state): State<AppState>,
    Json(body): Json<CreateSessionBody>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    let id = format!("chat-{}", short_hex(8));
    let ts = now_iso();
    conn.execute(
        "INSERT INTO chat_sessions (id, title, createdAt, targetServerId, messages) VALUES (?1, ?2, ?3, ?4, '[]')",
        params![id, body.title, ts, body.target_server_id],
    )?;
    let sess = conn.query_row(
        "SELECT id, title, createdAt, targetServerId, messages FROM chat_sessions WHERE id = ?1",
        params![id],
        row_to_chat_session,
    )?;
    Ok(Json(sess))
}

async fn delete_chat_session(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let conn = state.conn()?;
    conn.execute("DELETE FROM chat_sessions WHERE id = ?1", params![session_id])?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendChatBody {
    text: String,
    target_server_id: Option<String>,
    #[serde(default = "def_lang")]
    lang: String,
    provider_id: Option<String>,
    model: Option<String>,
}
fn def_lang() -> String { "id".to_string() }

async fn send_chat_message(
    State(state): State<AppState>,
    Path(session_id): Path<String>,
    Json(body): Json<SendChatBody>,
) -> Result<Json<Value>, ApiError> {
    let (sess_target, history) = {
        let conn = state.conn()?;
        let existing = conn
            .query_row(
                "SELECT id, title, createdAt, targetServerId, messages FROM chat_sessions WHERE id = ?1",
                params![session_id],
                row_to_chat_session,
            )
            .optional()?;
        match existing {
            Some(s) => (
                s["targetServerId"].as_str().map(ToString::to_string),
                s["messages"].as_array().cloned().unwrap_or_default(),
            ),
            None => {
                conn.execute(
                    "INSERT INTO chat_sessions (id, title, createdAt, targetServerId, messages) VALUES (?1, 'HyperView Ops', ?2, ?3, '[]')",
                    params![session_id, now_iso(), body.target_server_id],
                )?;
                (body.target_server_id.clone(), Vec::new())
            }
        }
    };

    let eff_target = body.target_server_id.as_deref().or(sess_target.as_deref());
    let hist_start = history.len().saturating_sub(8);
    let user_msg = json!({
        "id": format!("msg-u-{}", short_hex(8)),
        "role": "user",
        "content": body.text,
        "createdAt": now_iso(),
    });

    let assistant_msg = run_ai_agent(
        &state,
        &body.text,
        eff_target,
        &body.lang,
        body.provider_id.as_deref(),
        body.model.as_deref(),
        &history[hist_start..],
    )
    .await;

    let conn = state.conn()?;
    let sess = conn.query_row(
        "SELECT id, title, createdAt, targetServerId, messages FROM chat_sessions WHERE id = ?1",
        params![session_id],
        row_to_chat_session,
    )?;
    let mut msgs = sess["messages"].as_array().cloned().unwrap_or_default();
    let mut title = sess["title"].as_str().unwrap_or("HyperView Ops").to_string();
    if msgs.is_empty() {
        let short = truncate_chars(&body.text, 34);
        title = if body.text.chars().count() > 34 {
            format!("{short}...")
        } else {
            short
        };
    }
    let next_target = body.target_server_id.or(sess_target);
    msgs.push(user_msg.clone());
    msgs.push(assistant_msg.clone());

    conn.execute(
        "UPDATE chat_sessions SET title = ?1, targetServerId = ?2, messages = ?3 WHERE id = ?4",
        params![title, next_target, Value::Array(msgs).to_string(), session_id],
    )?;

    let updated_sess = conn.query_row(
        "SELECT id, title, createdAt, targetServerId, messages FROM chat_sessions WHERE id = ?1",
        params![session_id],
        row_to_chat_session,
    )?;
    Ok(Json(json!({
        "session": updated_sess,
        "userMessage": user_msg,
        "assistantMessage": assistant_msg,
    })))
}
