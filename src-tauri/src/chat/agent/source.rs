//! Per-profile read-only roots. Absolute local paths are granted by a native picker only.
use crate::{
    aws::{runtime::runtime_for_context, s3_client},
    db::repository,
    error::{AppError, AppResult},
    mcp::{log_destinations::parse_s3_uri, sanitize::sanitize},
    models::AwsCommandContext,
};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqlitePool;
use std::{
    path::Path,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;

static SWITCH: LazyLock<Mutex<CancellationToken>> =
    LazyLock::new(|| Mutex::new(CancellationToken::new()));

pub fn switch_token() -> CancellationToken {
    SWITCH.lock().unwrap().clone()
}

pub fn account_changed() {
    std::mem::take(&mut *SWITCH.lock().unwrap()).cancel();
    CACHE.lock().unwrap().clear();
}

#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    assistant_ids: Vec<String>,
    name: String,
    description: String,
    instructions: String,
    extensions: String,
    ignore: String,
    priority: i32,
    enabled: bool,
    recursive: bool,
    search: bool,
    read: bool,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            assistant_ids: vec![],
            name: "ETL".into(),
            description: String::new(),
            instructions: String::new(),
            extensions:
                "py,scala,java,sql,hql,properties,conf,xml,yaml,yml,json,ini,toml,md,txt,sh".into(),
            ignore: "target,build,node_modules,venv,dist,__pycache__".into(),
            priority: 10,
            enabled: true,
            recursive: true,
            search: true,
            read: true,
        }
    }
}
#[derive(Clone, Serialize, PartialEq)]
pub struct Workspace {
    pub id: String,
    root: String,
    config: Config,
}
fn invalid() -> AppError {
    AppError::validation("Workspace unavailable or outside permitted scope.")
}
fn db(e: sqlx::Error) -> AppError {
    AppError::storage(e.to_string())
}
pub async fn check(pool: &SqlitePool, account: &str, region: &str) -> AppResult<()> {
    if !repository::active_aws_account(pool)
        .await?
        .is_some_and(|a| a.id == account && a.region == region)
    {
        return Err(invalid());
    }
    Ok(())
}
pub async fn list(pool: &SqlitePool, account: &str, region: &str) -> AppResult<Vec<Workspace>> {
    check(pool, account, region).await?;
    let rows = sqlx::query_as::<_, (String, String, String)>(
        "select id,root,config from ai_workspace where account=? and region=? order by rowid",
    )
    .bind(account)
    .bind(region)
    .fetch_all(pool)
    .await
    .map_err(db)?;
    let mut result = Vec::new();
    for (id, root, raw) in rows {
        result.push(Workspace {
            id,
            root,
            config: serde_json::from_str(&raw).map_err(|_| invalid())?,
        });
    }
    result.sort_by_key(|w| std::cmp::Reverse(w.config.priority));
    Ok(result)
}
#[tauri::command]
pub async fn workspaces(account: String, region: String) -> AppResult<Vec<Workspace>> {
    list(&repository::pool().await?, &account, &region).await
}
#[tauri::command]
pub async fn change_workspace(
    account: String,
    region: String,
    action: String,
    id: Option<String>,
    uri: Option<String>,
    config: Option<Config>,
) -> AppResult<Vec<Workspace>> {
    let pool = repository::pool().await?;
    let old = list(&pool, &account, &region).await?;
    let existing = old.iter().find(|w| Some(&w.id) == id.as_ref());
    if action == "remove" {
        sqlx::query("delete from ai_workspace where id=? and account=? and region=?")
            .bind(&existing.ok_or_else(invalid)?.id)
            .bind(&account)
            .bind(&region)
            .execute(&pool)
            .await
            .map_err(db)?;
    } else {
        let mut cfg = config.ok_or_else(invalid)?;
        cfg.assistant_ids.clear();
        if cfg.name.trim().is_empty() || json!(cfg).to_string().len() > 4096 {
            return Err(invalid());
        }
        let root = match action.as_str() {
            "edit" => existing.ok_or_else(invalid)?.root.clone(),
            "local" => {
                let _slot =
                    crate::commands::dialogs::DialogSlot::try_acquire().ok_or_else(invalid)?;
                let Some(folder) = rfd::AsyncFileDialog::new().pick_folder().await else {
                    return Ok(old);
                };
                let p = folder.path().canonicalize()?;
                if p.parent().is_none() {
                    return Err(invalid());
                }
                p.to_str().ok_or_else(invalid)?.to_owned()
            }
            "s3" => {
                let (b, p) =
                    parse_s3_uri(uri.as_deref().unwrap_or_default()).ok_or_else(invalid)?;
                if b.contains(['\\', ' ']) || p.split('/').any(|c| matches!(c, "." | "..")) {
                    return Err(invalid());
                }
                format!("s3://{b}/{p}")
            }
            _ => return Err(invalid()),
        };
        check(&pool, &account, &region).await?;
        if action == "edit" {
            sqlx::query("update ai_workspace set config=json_set(?,'$.assistantIds',json_extract(config,'$.assistantIds')) where account=? and region=? and id=?")
                .bind(json!(cfg).to_string())
                .bind(&account)
                .bind(&region)
                .bind(id)
                .execute(&pool)
                .await
                .map_err(db)?;
        } else {
            if old.iter().any(|w| w.root == root) {
                return Err(AppError::validation("Folder already added."));
            }
            sqlx::query("insert into ai_workspace values(?,?,?,?,?)")
                .bind(uuid::Uuid::new_v4().to_string())
                .bind(&account)
                .bind(&region)
                .bind(root)
                .bind(json!(cfg).to_string())
                .execute(&pool)
                .await
                .map_err(db)?;
        }
    }
    CACHE.lock().unwrap().clear();
    list(&pool, &account, &region).await
}
#[tauri::command]
pub async fn set_assistant_workspace(
    account: String,
    region: String,
    assistant: String,
    id: String,
    selected: bool,
) -> AppResult<Vec<Workspace>> {
    let pool = repository::pool().await?;
    set_default(&pool, &account, &region, &assistant, &id, selected).await?;
    list(&pool, &account, &region).await
}

pub(crate) async fn set_default(
    pool: &SqlitePool,
    account: &str,
    region: &str,
    assistant: &str,
    id: &str,
    selected: bool,
) -> AppResult<()> {
    check(pool, account, region).await?;
    let mut tx = pool.begin_with("begin immediate").await.map_err(db)?;
    let raw: String = sqlx::query_scalar(
        "select config from ai_workspace where id=? and account=? and region=?
         and exists(select 1 from chat_assistants where id=?)
         and exists(select 1 from aws_accounts where id=? and region=? and is_active=1)",
    )
    .bind(id)
    .bind(account)
    .bind(region)
    .bind(assistant)
    .bind(account)
    .bind(region)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?
    .ok_or_else(invalid)?;
    let mut config: Config = serde_json::from_str(&raw).map_err(|_| invalid())?;
    config.assistant_ids.retain(|s| s != assistant);
    if selected {
        if !config.enabled {
            return Err(invalid());
        }
        config.assistant_ids.push(assistant.into());
    }
    sqlx::query("update ai_workspace set config=? where id=?")
        .bind(json!(config).to_string())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    tx.commit().await.map_err(db)
}

#[tauri::command]
pub async fn select_workspaces(
    account: String,
    region: String,
    session: String,
    ids: Option<Vec<String>>,
) -> AppResult<()> {
    let pool = repository::pool().await?;
    select_for_session(&pool, &account, &region, &session, ids.as_deref()).await
}

pub(crate) async fn select_for_session(
    pool: &SqlitePool,
    account: &str,
    region: &str,
    session: &str,
    ids: Option<&[String]>,
) -> AppResult<()> {
    let all = list(pool, account, region).await?;
    if ids
        .unwrap_or_default()
        .iter()
        .any(|id| !all.iter().any(|w| w.id == *id && w.enabled()))
    {
        return Err(invalid());
    }
    let s = crate::db::chat::session_by_id(pool, session).await?;
    if s.job
        .is_some_and(|j| j.account_id != account || j.region != region)
    {
        return Err(invalid());
    }
    let r = sqlx::query(
        "insert into ai_scope(session, account, region, selection) values(?,?,?,?)
         on conflict(session) do update set selection=excluded.selection
         where account=excluded.account and region=excluded.region",
    )
    .bind(session)
    .bind(account)
    .bind(region)
    .bind(json!(ids).to_string())
    .execute(pool)
    .await
    .map_err(db)?;
    if r.rows_affected() != 1 {
        return Err(invalid());
    }
    Ok(())
}

const FILE_LIMIT: u64 = 2 * 1024 * 1024;
static SECRET: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)password|passwd|secret|token|api[_-]?key|access[_-]?key|authorization|private key|://[^/\s]+:[^/\s]+@").unwrap()
});
pub(crate) fn safe(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 1024
        && !path.contains(['\\', ':'])
        && !path.chars().any(char::is_control)
        && path.split('/').all(|p| {
            !p.is_empty()
                && !p.starts_with('.')
                && !matches!(
                    p.to_lowercase().as_str(),
                    "credentials" | "id_rsa" | "id_ed25519" | "secrets" | "private"
                )
        })
}
fn masked(line: &str) -> String {
    if SECRET.is_match(line) {
        "[redacted]".into()
    } else {
        sanitize(&line.chars().take(400).collect::<String>())
    }
}
#[derive(Clone)]
struct Index {
    paths: Vec<String>,
    partial: bool,
}
type Cache = Vec<(String, Instant, Index)>;
static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(|| Mutex::new(vec![]));
impl Workspace {
    /// Both the folder and the assistant must permit a content operation.
    pub fn restricted(mut self, search: bool, read: bool) -> Self {
        // Only the current assistant's access affects the in-flight scope.
        self.config.assistant_ids.clear();
        self.config.search &= search;
        self.config.read &= read;
        self
    }
    pub fn assigned_to(&self, assistant: &str) -> bool {
        self.config.assistant_ids.iter().any(|a| a == assistant)
    }
    pub fn enabled(&self) -> bool {
        self.config.enabled
    }
    pub fn can_search(&self) -> bool {
        self.config.search
    }
    pub fn can_read(&self) -> bool {
        self.config.read
    }
    pub fn info(&self) -> Value {
        let c = &self.config;
        json!({
            "id": self.id,
            "name": sanitize(&c.name),
            "type": if self.root.starts_with("s3://") { "s3" } else { "local" },
            "description": masked(&c.description),
            "instructions": c.instructions.lines().map(masked).collect::<Vec<_>>().join("\n"),
            "priority": c.priority,
            "extensions": c.extensions,
            "excludedFolders": c.ignore,
            "canRead": c.read,
            "canSearch": c.search,
            "recursive": c.recursive
        })
    }
    fn directory(&self, path: &str) -> bool {
        safe(path)
            && self.config.recursive
            && !path.split('/').any(|p| {
                self.config
                    .ignore
                    .split(',')
                    .any(|i| i.trim().eq_ignore_ascii_case(p))
            })
    }
    fn allowed(&self, path: &str) -> bool {
        if !safe(path)
            || path
                .rsplit_once('/')
                .is_some_and(|(d, _)| !self.directory(d))
        {
            return false;
        }
        let name = path.rsplit('/').next().unwrap().to_lowercase();
        let Some((_, ext)) = name.rsplit_once('.') else {
            return false;
        };
        !matches!(
            ext,
            "pem" | "key" | "p12" | "pfx" | "env" | "jks" | "kdbx" | "der" | "keystore"
        ) && ![
            "credentials",
            "secret",
            "id_rsa",
            "id_ed25519",
            "private_key",
            "service-account",
        ]
        .iter()
        .any(|p| name.contains(p))
            && self.config.extensions.split(',').any(|e| {
                e.trim()
                    .trim_start_matches("*.")
                    .trim_start_matches('.')
                    .eq_ignore_ascii_case(ext)
            })
    }
    async fn index(
        &self,
        app: Option<&tauri::AppHandle>,
        account: &str,
        subdir: &str,
    ) -> AppResult<Index> {
        if !subdir.is_empty() && !self.directory(subdir) {
            return Err(invalid());
        }
        let key = json!([account, self.id, self.config, subdir]).to_string();
        if let Some((_, _, idx)) = CACHE
            .lock()
            .unwrap()
            .iter()
            .find(|(k, t, _)| k == &key && t.elapsed() < Duration::from_secs(300))
        {
            return Ok(idx.clone());
        }
        let mut paths = Vec::new();
        let mut partial = false;
        if let Some((bucket, prefix)) = parse_s3_uri(&self.root) {
            let runtime = runtime_for_context(
                app.ok_or_else(invalid)?,
                AwsCommandContext {
                    account_id: Some(account.into()),
                },
            )
            .await?;
            let client = s3_client::client_for_bucket(&runtime, &bucket).await?;
            let scan_prefix = if subdir.is_empty() {
                prefix.clone()
            } else {
                format!("{prefix}{subdir}/")
            };
            let mut pages = client
                .list_objects_v2()
                .bucket(bucket)
                .prefix(scan_prefix)
                .set_delimiter((!self.config.recursive).then(|| "/".into()))
                .into_paginator()
                .send();
            let mut count = 0;
            while let Some(page) = pages.next().await {
                let page = page.map_err(|_| invalid())?;
                count += 1;
                for file in page.contents() {
                    if let Some(rel) =
                        file.key()
                            .and_then(|k| k.strip_prefix(&prefix))
                            .filter(|p| {
                                self.allowed(p)
                                    && file.size().unwrap_or_default() <= FILE_LIMIT as i64
                            })
                    {
                        paths.push(rel.to_owned())
                    }
                }
                if count >= 10 {
                    partial = page.is_truncated() == Some(true);
                    break;
                }
            }
        } else {
            let root = Path::new(&self.root);
            if tokio::fs::canonicalize(root).await? != root {
                return Err(invalid());
            }
            let mut stack = vec![subdir.to_owned()];
            let mut count = 0;
            'walk: while let Some(parent) = stack.pop() {
                let directory = root.join(&parent);
                if tokio::fs::canonicalize(&directory).await? != directory {
                    return Err(invalid());
                }
                let mut entries = tokio::fs::read_dir(directory).await?;
                while let Some(file) = entries.next_entry().await? {
                    count += 1;
                    if count > 10000 {
                        partial = true;
                        break 'walk;
                    }
                    let Ok(name) = file.file_name().into_string() else {
                        continue;
                    };
                    let path = if parent.is_empty() {
                        name
                    } else {
                        format!("{parent}/{name}")
                    };
                    let kind = file.file_type().await?;
                    if kind.is_dir() && self.directory(&path) {
                        stack.push(path)
                    } else if kind.is_file()
                        && self.allowed(&path)
                        && file.metadata().await?.len() <= FILE_LIMIT
                    {
                        paths.push(path)
                    }
                }
            }
        }
        paths.sort();
        let idx = Index { paths, partial };
        let mut cache = CACHE.lock().unwrap();
        if cache.len() >= 8 {
            cache.remove(0);
        }
        cache.push((key, Instant::now(), idx.clone()));
        Ok(idx)
    }
    async fn text(
        &self,
        app: Option<&tauri::AppHandle>,
        account: &str,
        path: &str,
    ) -> AppResult<String> {
        if !self.allowed(path) {
            return Err(invalid());
        }
        let mut bytes = Vec::new();
        if let Some((bucket, prefix)) = parse_s3_uri(&self.root) {
            let runtime = runtime_for_context(
                app.ok_or_else(invalid)?,
                AwsCommandContext {
                    account_id: Some(account.into()),
                },
            )
            .await?;
            let client = s3_client::client_for_bucket(&runtime, &bucket).await?;
            let object = client
                .get_object()
                .bucket(bucket)
                .key(format!("{prefix}{path}"))
                .send()
                .await
                .map_err(|_| invalid())?;
            object
                .body
                .into_async_read()
                .take(FILE_LIMIT + 1)
                .read_to_end(&mut bytes)
                .await?;
        } else {
            let root = Path::new(&self.root);
            let file = root.join(path);
            if tokio::fs::canonicalize(&file).await? != file || !file.is_file() {
                return Err(invalid());
            }
            tokio::fs::File::open(file)
                .await?
                .take(FILE_LIMIT + 1)
                .read_to_end(&mut bytes)
                .await?;
        }
        if bytes.len() > FILE_LIMIT as usize {
            return Err(invalid());
        }
        let text = String::from_utf8(bytes).map_err(|_| invalid())?;
        if text.contains('\0') || text.contains("PRIVATE KEY-----") {
            return Err(invalid());
        }
        Ok(text)
    }
    pub async fn query(
        &self,
        app: Option<&tauri::AppHandle>,
        account: &str,
        name: &str,
        args: &Value,
    ) -> AppResult<Value> {
        let path = args["path"].as_str().unwrap_or_default();
        if name == "read_workspace_file" && self.config.read {
            let start = args["startLine"].as_u64().unwrap_or(1).clamp(1, FILE_LIMIT) as usize;
            let end = args["endLine"]
                .as_u64()
                .unwrap_or(start as u64 + 79)
                .clamp(start as u64, start as u64 + 199) as usize;
            let text = self.text(app, account, path).await?;
            let mut rows = text.lines().skip(start - 1);
            let lines: Vec<_> = rows
                .by_ref()
                .take(end - start + 1)
                .enumerate()
                .map(|(i, l)| format!("{}: {}", i + start, masked(l)))
                .collect();
            return Ok(
                json!({"workspaceId":self.id,"path":path,"startLine":start,"lines":lines,"partial":rows.next().is_some()}),
            );
        }
        let search = name == "search_workspace";
        let list = name == "list_workspace_files";
        if !(list || search && self.config.search || name == "find_workspace_files") {
            return Err(invalid());
        }
        let q = args["query"].as_str().unwrap_or_default();
        if search && (q.trim().is_empty() || q.len() > 256) {
            return Err(invalid());
        }
        let pattern = args["pattern"].as_str().unwrap_or("**/*");
        if pattern.len() > 256 {
            return Err(invalid());
        }
        let matcher = glob(pattern)?;
        // Narrow at the source so a deep directory remains reachable even if
        // a broader listing hit the index limit.
        let subdir = if list {
            path.strip_suffix('/').unwrap_or(path)
        } else {
            pattern
                .split(['*', '?'])
                .next()
                .unwrap_or_default()
                .rsplit_once('/')
                .map(|(d, _)| d)
                .unwrap_or_default()
        };
        let idx = self.index(app, account, subdir).await?;
        let prefix = if list && !subdir.is_empty() {
            format!("{subdir}/")
        } else {
            String::new()
        };
        let mut partial = idx.partial;
        let mut hits = vec![];
        let mut files = 0;
        let mut dirs = std::collections::HashSet::new();
        'scan: for file in idx.paths {
            let Some(rel) = file.strip_prefix(&prefix) else {
                continue;
            };
            if !matcher.is_match(&file) {
                continue;
            }
            if list {
                let entry = rel
                    .split_once('/')
                    .map(|(d, _)| format!("{prefix}{d}/"))
                    .unwrap_or(file);
                if dirs.insert(entry.clone()) {
                    hits.push(json!({"path":entry}))
                }
            } else if !search {
                hits.push(json!({"path":file}))
            } else {
                if files >= 8 {
                    partial = true;
                    break;
                }
                files += 1;
                let Ok(text) = self.text(app, account, &file).await else {
                    partial = true;
                    continue;
                };
                for (i, line) in text.lines().enumerate() {
                    if line.contains(q) && !SECRET.is_match(line) {
                        let mut hit = json!({"path":file,"line":i+1});
                        if self.config.read {
                            hit["text"] = json!(masked(line));
                        }
                        hits.push(hit);
                        if hits.len() == 30 {
                            partial = true;
                            break 'scan;
                        }
                    }
                }
            }
            if hits.len() >= 30 {
                partial = true;
                break;
            }
        }
        Ok(json!({"workspaceId":self.id,"matches":hits,"partial":partial}))
    }
}
fn glob(pattern: &str) -> AppResult<Regex> {
    let mut out = String::from("^");
    let mut chars = pattern.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '*' if chars.next_if_eq(&'*').is_some() => {
                out.push_str(if chars.next_if_eq(&'/').is_some() {
                    "(?:.*/)?"
                } else {
                    ".*"
                })
            }
            '*' => out.push_str("[^/]*"),
            '?' => out.push_str("[^/]"),
            _ => out.push_str(&regex::escape(&ch.to_string())),
        }
    }
    Regex::new(&(out + "$")).map_err(|_| invalid())
}
#[tauri::command]
pub async fn workspace_preview(
    app: tauri::AppHandle,
    account: String,
    region: String,
    id: String,
    path: String,
    line: u64,
) -> AppResult<Value> {
    let pool = repository::pool().await?;
    let w = list(&pool, &account, &region)
        .await?
        .into_iter()
        .find(|w| w.enabled() && w.id == id)
        .ok_or_else(invalid)?;
    let result = w
        .query(
            Some(&app),
            &account,
            "read_workspace_file",
            &json!({"path":path,"startLine":line.saturating_sub(12).max(1)}),
        )
        .await
        .map_err(|_| invalid())?;
    if !list(&pool, &account, &region).await?.contains(&w) {
        return Err(invalid());
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn local_search_read_and_list_respect_rules_and_bounds() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let mut w = Workspace {
            id: uuid::Uuid::new_v4().to_string(),
            root: root.to_string_lossy().into_owned(),
            config: Config::default(),
        };
        std::fs::create_dir(root.join("src")).unwrap();
        let file = root.join("src/model.sql");
        std::fs::write(&file, "password=example\nselect example;\nselect 2;").unwrap();
        std::fs::write(root.join(".env"), "Never expose").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&file, root.join("link.sql")).unwrap();
        let list = w
            .query(None, "a", "list_workspace_files", &json!({}))
            .await
            .unwrap();
        assert_eq!(list["matches"], json!([{"path":"src/"}]));
        let search = w
            .query(
                None,
                "a",
                "search_workspace",
                &json!({"query":"example","pattern":"**/*.sql"}),
            )
            .await
            .unwrap();
        assert_eq!(
            search["matches"],
            json!([{"path":"src/model.sql","line":2,"text":"select example;"}])
        );
        // A scoped search can see files under its prefix even if a broader
        // directory snapshot was partial or taken before the file was added.
        std::fs::create_dir(root.join("src/sql")).unwrap();
        std::fs::write(root.join("src/sql/new.sql"), "select 1").unwrap();
        let narrowed = w
            .query(
                None,
                "a",
                "find_workspace_files",
                &json!({"pattern":"src/sql/**/*.sql"}),
            )
            .await
            .unwrap();
        assert_eq!(narrowed["matches"], json!([{"path":"src/sql/new.sql"}]));
        for path in ["../other", "/etc", "target", "src/../src"] {
            assert!(w
                .query(None, "a", "list_workspace_files", &json!({"path":path}))
                .await
                .is_err());
        }
        let search_only = w.clone().restricted(true, false);
        let matches = search_only
            .query(
                None,
                "a",
                "search_workspace",
                &json!({"pattern":"src/*.sql","query":"example"}),
            )
            .await
            .unwrap();
        assert_eq!(
            matches["matches"],
            json!([{"path":"src/model.sql","line":2}])
        );
        let read = w
            .query(
                None,
                "a",
                "read_workspace_file",
                &json!({"path":"src/model.sql","endLine":2}),
            )
            .await
            .unwrap();
        assert_eq!(read["partial"], true);
        assert_eq!(read["lines"][0], "1: [redacted]");
        assert!(w
            .query(
                None,
                "a",
                "read_workspace_file",
                &json!({"path":"link.sql"})
            )
            .await
            .is_err());
        std::fs::write(&file, "updated").unwrap();
        assert_eq!(
            w.query(
                None,
                "a",
                "read_workspace_file",
                &json!({"path":"src/model.sql"})
            )
            .await
            .unwrap()["lines"][0],
            "1: updated"
        );
        w.config.read = false;
        let locations = w
            .query(None, "a", "search_workspace", &json!({"query":"updated"}))
            .await
            .unwrap();
        assert_eq!(
            locations["matches"],
            json!([{"path":"src/model.sql","line":1}])
        );
        w.config.search = false;
        assert!(w
            .query(
                None,
                "a",
                "read_workspace_file",
                &json!({"path":"src/model.sql"})
            )
            .await
            .is_err());
        assert!(w
            .query(None, "a", "search_workspace", &json!({"query":"updated"}))
            .await
            .is_err());
    }
    #[test]
    fn bounded_paths_and_patterns() {
        let mut w = Workspace {
            id: "1".into(),
            root: "".into(),
            config: Config::default(),
        };
        for p in [
            "../a.py",
            "/a.py",
            ".git/x.py",
            "dir/.env",
            "target/test.py",
            "a\\x.py",
            "credentials.json",
            "key.pem",
            "a//b.py",
        ] {
            assert!(!w.allowed(p), "{p}")
        }
        assert!(w.allowed("src/job.properties"));
        w.config.recursive = false;
        assert!(!w.allowed("src/a.py"));
        assert!(glob("**/Job*.scala").unwrap().is_match("JobMain.scala"));
        assert!(!glob("*.py").unwrap().is_match("a/job.py"));
        assert_eq!(masked("password=abc"), "[redacted]");
    }
}
