//! Host-managed authentication. Only an explicitly enabled binary may receive a turn.
pub(crate) mod claude;
mod server;
pub mod source;
pub(super) use server::Server;

use crate::db::repository;
use crate::error::{AppError, AppResult};
use serde::Serialize;
use sqlx::SqlitePool;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Clone, Copy, PartialEq, Eq, serde::Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    #[default]
    Codex,
    Claude,
}
impl Agent {
    pub fn name(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        }
    }
    pub fn from_id(id: &str) -> Option<Self> {
        match id.strip_prefix("agent:")?.split_once(':')?.0 {
            "codex" => Some(Self::Codex),
            "claude" => Some(Self::Claude),
            _ => None,
        }
    }
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    path: Option<PathBuf>,
    enabled: bool,
    version: Option<String>,
    authenticated: bool,
    models: Vec<AgentModel>,
    error: Option<String>,
    claude_paths: Option<ClaudePaths>,
    provider_host: Option<String>,
}

#[derive(Serialize)]
pub(super) struct AgentModel {
    pub id: String,
    pub efforts: Vec<String>,
}

fn discover(agent: Agent) -> Option<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path).filter(|p| p.is_absolute()));
    }
    if let Some(home) = dirs::home_dir() {
        dirs.push(home.join(".local/bin"));
    }
    #[cfg(unix)]
    dirs.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    dirs.into_iter()
        .map(|p| p.join(format!("{}{}", agent.name(), std::env::consts::EXE_SUFFIX)))
        .find(|p| p.is_file())
}

async fn settings(pool: &SqlitePool, agent: Agent) -> AppResult<(Option<PathBuf>, bool)> {
    let row: Option<(String, bool)> =
        sqlx::query_as("select path, enabled from local_agent where id=?")
            .bind(agent.name())
            .fetch_optional(pool)
            .await
            .map_err(|e| AppError::storage(e.to_string()))?;
    Ok(match row {
        Some((path, enabled)) => (Some(path.into()), enabled),
        None => (discover(agent), false),
    })
}

pub(super) async fn executable(pool: &SqlitePool, agent: Agent) -> AppResult<PathBuf> {
    let (path, enabled) = settings(pool, agent).await?;
    path.filter(|p| enabled && p.is_file())
        .ok_or_else(|| AppError::validation("Enable the CLI in Local agents."))
}

#[tauri::command]
pub async fn configure_local_agent(
    enabled: bool,
    pick: bool,
    reset: bool,
    agent: Option<Agent>,
) -> AppResult<AgentStatus> {
    let pool = repository::pool().await?;
    let agent = agent.unwrap_or_default();
    if reset {
        sqlx::query("delete from local_agent where id=?")
            .bind(agent.name())
            .execute(&pool)
            .await
            .map_err(|e| AppError::storage(e.to_string()))?;
    } else {
        let path = if pick {
            let Some(_slot) = crate::commands::dialogs::DialogSlot::try_acquire() else {
                return Err(AppError::validation("Another file dialog is open."));
            };
            let Some(file) = rfd::AsyncFileDialog::new().pick_file().await else {
                return local_agent_status(false, Some(agent)).await;
            };
            file.path().to_owned()
        } else {
            settings(&pool, agent)
                .await?
                .0
                .ok_or_else(|| AppError::validation("Agent executable not found."))?
        };
        if !path.is_absolute()
            || (pick && path.file_stem().and_then(|s| s.to_str()) != Some(agent.name()))
        {
            return Err(AppError::validation("Choose the matching CLI executable."));
        }
        sqlx::query("insert or replace into local_agent(id,path,enabled) values(?,?,?)")
            .bind(agent.name())
            .bind(path.to_string_lossy().as_ref())
            .bind(enabled && !pick)
            .execute(&pool)
            .await
            .map_err(|e| AppError::storage(e.to_string()))?;
    }
    local_agent_status(false, Some(agent)).await
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClaudePaths {
    directory: Option<String>,
    settings: Option<String>,
}

async fn claude_paths(pool: &SqlitePool) -> AppResult<ClaudePaths> {
    let mut paths = ClaudePaths::default();
    for (kind, path) in sqlx::query_as::<_, (String, String)>("select kind,path from claude_paths")
        .fetch_all(pool)
        .await
        .map_err(|e| AppError::storage(e.to_string()))?
    {
        match kind.as_str() {
            "directory" => paths.directory = Some(path),
            "settings" => paths.settings = Some(path),
            _ => (),
        }
    }
    Ok(paths)
}

#[tauri::command]
pub async fn configure_claude_path(directory: bool, clear: bool) -> AppResult<AgentStatus> {
    let pool = repository::pool().await?;
    let kind = if directory { "directory" } else { "settings" };
    if clear {
        sqlx::query("delete from claude_paths where kind=?")
            .bind(kind)
            .execute(&pool)
            .await
            .map_err(|e| AppError::storage(e.to_string()))?;
    } else {
        let Some(_slot) = crate::commands::dialogs::DialogSlot::try_acquire() else {
            return Err(AppError::validation("Another file dialog is open."));
        };
        let dialog = rfd::AsyncFileDialog::new();
        let file = if directory {
            dialog.pick_folder().await
        } else {
            dialog.add_filter("JSON", &["json"]).pick_file().await
        };
        if let Some(file) = file {
            let path = file.path();
            if !directory {
                claude::read_settings(path)?;
            }
            sqlx::query("insert or replace into claude_paths(kind,path) values(?,?)")
                .bind(kind)
                .bind(path.to_string_lossy().as_ref())
                .execute(&pool)
                .await
                .map_err(|e| AppError::storage(e.to_string()))?;
        }
    }
    local_agent_status(false, Some(Agent::Claude)).await
}

#[tauri::command]
pub async fn local_agent_status(probe: bool, agent: Option<Agent>) -> AppResult<AgentStatus> {
    let agent = agent.unwrap_or_default();
    let pool = repository::pool().await?;
    let (path, enabled) = settings(&pool, agent).await?;
    let mut status = AgentStatus {
        path,
        enabled,
        ..Default::default()
    };
    if agent == Agent::Claude {
        status.claude_paths = Some(claude_paths(&pool).await?);
    }
    if let Some(path) = status.path.as_deref().filter(|_| enabled || probe) {
        match tokio::time::timeout(Duration::from_secs(20), async {
            match agent {
                Agent::Codex => inspect(path).await,
                Agent::Claude => {
                    let profile = claude::Profile::load(status.claude_paths.as_ref().unwrap())?;
                    status.provider_host = profile.host.clone();
                    claude::inspect(path, &profile).await
                }
            }
        })
        .await
        {
            Ok(Ok((version, authenticated, models))) => {
                status.version = Some(version);
                status.authenticated = authenticated;
                status.models = models;
            }
            Ok(Err(e)) => status.error = Some(e.to_string()),
            Err(_) => status.error = Some("Agent check timed out.".into()),
        }
    }
    Ok(status)
}

async fn inspect(path: &Path) -> AppResult<(String, bool, Vec<AgentModel>)> {
    let mut server = Server::connect(path).await?;
    let authenticated = server.authenticated().await?;
    let mut models = Vec::new();
    if authenticated {
        let list = server.request("model/list", serde_json::json!({})).await?;
        for model in list["data"].as_array().into_iter().flatten() {
            if model["hidden"] == true {
                continue;
            }
            if let Some(id) = model["model"].as_str() {
                models.push(AgentModel {
                    id: id.into(),
                    efforts: model["supportedReasoningEfforts"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|e| e["reasoningEffort"].as_str().map(str::to_owned))
                        .collect(),
                });
            }
        }
        server.thread(None, "Read-only diagnostic.", &[]).await?;
    }
    Ok((server.version, authenticated, models))
}
