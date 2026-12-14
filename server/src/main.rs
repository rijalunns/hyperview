mod agent_dist;
mod ai;
mod db;
mod notifications;
mod observability;
mod policy;
mod routes;
mod security;
mod services;
mod state;

use axum::{
    extract::Request,
    http::{header, Method, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Json, Router,
};
use rust_embed::RustEmbed;
use serde_json::json;
use std::env;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;
use tower_http::cors::{Any, CorsLayer};

#[derive(RustEmbed)]
#[folder = "../frontend/dist"]
struct FrontendAssets;

async fn auth_middleware(mut req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let method = req.method().clone();

    if method == Method::OPTIONS
        || !path.starts_with("/api/")
        || path == "/api/health"
        || path == "/api/auth/login"
        || path.starts_with("/api/agent/")
        || (path.starts_with("/api/automations/") && path.ends_with("/webhook"))
    {
        return next.run(req).await;
    }

    let token = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .map(str::trim)
        .unwrap_or("");

    let Some(claims) = security::verify_auth_token(token) else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "detail": "Authentication required" })),
        )
            .into_response();
    };

    let username = claims["sub"].as_str().unwrap_or("admin").to_string();
    let role = claims["role"].as_str().unwrap_or("admin").to_string();
    req.extensions_mut()
        .insert(routes::auth::AuthUser { username, role });
    next.run(req).await
}

async fn static_spa_handler(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    if raw_path.starts_with("api/") {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "detail": "API endpoint not found" })),
        )
            .into_response();
    }

    let asset_path = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(content) = FrontendAssets::get(asset_path) {
        let mime = mime_guess::from_path(asset_path).first_or_octet_stream();
        return (
            [(header::CONTENT_TYPE, mime.as_ref().to_string())],
            content.data.into_owned(),
        )
            .into_response();
    }

    if let Some(index) = FrontendAssets::get("index.html") {
        return (
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            index.data.into_owned(),
        )
            .into_response();
    }

    (
        StatusCode::NOT_FOUND,
        "Frontend dist not embedded. Run `npm run build` in frontend/ first.",
    )
        .into_response()
}

fn resolve_root_dir() -> PathBuf {
    if let Ok(explicit) = env::var("HYPERVIEW_ROOT") {
        let p = PathBuf::from(explicit);
        if p.exists() {
            return p;
        }
    }
    if let Ok(cwd) = env::current_dir() {
        if cwd.join("agent").is_dir() || cwd.join("data").is_dir() {
            return cwd;
        }
        if let Some(parent) = cwd.parent() {
            if parent.join("agent").is_dir() || parent.join("data").is_dir() {
                return parent.to_path_buf();
            }
        }
    }
    PathBuf::from(".")
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    let root_dir = resolve_root_dir();
    let db_path = env::var("DB_PATH")
        .ok()
        .map(PathBuf::from)
        .unwrap_or_else(|| root_dir.join("data").join("hyperview.db"));

    let pool = db::create_pool(&db_path).expect("SQLite pool creation failed");
    {
        let conn = pool.get().expect("SQLite connection failed");
        db::init_schema(&conn).expect("DB schema init failed");
        db::ensure_schema_upgrades(&conn).expect("DB schema upgrade failed");
        db::seed_database(&conn).expect("DB seed failed");
    }

    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .expect("reqwest client init");

    let app_state = state::AppState {
        db: pool,
        http,
        root_dir,
        db_path: db_path.clone(),
    };

    let sched_state = app_state.clone();
    tokio::spawn(async move {
        let mut prune_tick: u64 = 0;
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            prune_tick += 1;
            let notes = {
                let Ok(conn) = sched_state.conn() else {
                    continue;
                };
                let notes = services::run_due_scheduled_automations(&conn);
                if prune_tick % 120 == 0 {
                    services::prune_old_telemetry(&conn, 14);
                }
                notes
            };
            for n in notes {
                notifications::dispatch_alert_notifications(
                    &sched_state,
                    &n.event,
                    &n.title,
                    &n.message,
                    Some(&n.html),
                    &n.severity,
                )
                .await;
            }
        }
    });

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers(Any);

    let app = Router::<state::AppState>::new()
        .merge(routes::api_router())
        .fallback(static_spa_handler)
        .layer(middleware::from_fn(auth_middleware))
        .layer(cors)
        .with_state(app_state);

    let host = env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
    let port: u16 = env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8000);
    let addr: SocketAddr = format!("{host}:{port}")
        .parse()
        .unwrap_or_else(|_| SocketAddr::from(([0, 0, 0, 0], 8000)));

    println!(
        "[HyperView] Rust Control Plane v0.2.0 listening on http://{addr} (DB: {})",
        db_path.display()
    );

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");
    axum::serve(listener, app)
        .await
        .expect("Server crashed");
}
