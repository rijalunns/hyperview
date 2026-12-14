pub mod ai_settings;
pub mod alerts;
pub mod auth;
pub mod automations;
pub mod ops;
pub mod servers;

use crate::state::AppState;
use axum::Router;

pub fn api_router() -> Router<AppState> {
    Router::new()
        .merge(auth::router())
        .merge(servers::router())
        .merge(ops::router())
        .merge(alerts::router())
        .merge(automations::router())
        .merge(ai_settings::router())
        .merge(crate::agent_dist::router())
}
