use crate::aws::{runtime::runtime_for_context, s3_client};
use crate::error::{AppError, AppResult};
use crate::models::AwsCommandContext;
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Read};
use tauri::AppHandle;

const MAX_JAR: u64 = 128 * 1024 * 1024;
const MAX_MANIFEST: u64 = 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JarRequest {
    account_id: String,
    bucket: String,
    key: String,
    class_name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JarInfo {
    main_class: Option<String>,
    class_found: Option<bool>,
}

fn inspect(bytes: &[u8], requested: &str) -> AppResult<JarInfo> {
    let mut jar = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| AppError::validation("Invalid JAR archive."))?;
    let contains = |name: &str| {
        jar.index_for_name(&format!("{}.class", name.replace('.', "/")))
            .is_some()
    };
    let class_found = (!requested.is_empty()).then(|| contains(requested));
    let mut main_class = None;
    if let Ok(file) = jar.by_name("META-INF/MANIFEST.MF") {
        let mut manifest = String::new();
        file.take(MAX_MANIFEST + 1)
            .read_to_string(&mut manifest)
            .map_err(|_| AppError::validation("Invalid JAR manifest."))?;
        if manifest.len() as u64 > MAX_MANIFEST {
            return Err(AppError::validation("JAR manifest is too large."));
        }
        // Only main-section attributes apply to the archive. Unfold continuation lines.
        let text = manifest.replace("\r\n", "\n").replace('\r', "\n");
        let section = text
            .split("\n\n")
            .next()
            .unwrap_or_default()
            .replace("\n ", "");
        main_class = section.lines().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.eq_ignore_ascii_case("Main-Class")
                .then(|| value.trim().to_owned())
        });
    }
    let main_class = main_class.filter(|name| {
        !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_alphanumeric() || matches!(c, '_' | '.' | '$'))
            && jar
                .index_for_name(&format!("{}.class", name.replace('.', "/")))
                .is_some()
    });
    Ok(JarInfo {
        main_class,
        class_found,
    })
}

#[tauri::command]
pub async fn inspect_s3_jar(app: AppHandle, request: JarRequest) -> AppResult<JarInfo> {
    if !request.key.to_ascii_lowercase().ends_with(".jar") {
        return Err(AppError::validation("Select a JAR file."));
    }
    let runtime = runtime_for_context(
        &app,
        AwsCommandContext {
            account_id: Some(request.account_id),
        },
    )
    .await?;
    let client = s3_client::client_for_bucket(&runtime, &request.bucket).await?;
    let response = client
        .get_object()
        .bucket(request.bucket)
        .key(request.key)
        .send()
        .await
        .map_err(|error| AppError::aws_for_account_sdk("s3", runtime.account.id, error))?;
    if response.content_length().unwrap_or_default() > MAX_JAR as i64 {
        return Err(AppError::validation(
            "JAR exceeds the 128 MiB inspection limit.",
        ));
    }
    let bytes = response
        .body
        .collect()
        .await
        .map_err(|error| AppError::aws("s3", error))?
        .into_bytes();
    tokio::task::spawn_blocking(move || inspect(&bytes, &request.class_name))
        .await
        .map_err(|_| AppError::validation("Failed to inspect JAR."))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reads_only_declared_classes_present_in_the_archive() {
        let mut jar = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        jar.start_file("META-INF/MANIFEST.MF", options).unwrap();
        jar.write_all(b"Manifest-Version: 1.0\r\nMain-Class: org.example.\r\n Main\r\n\r\n")
            .unwrap();
        jar.start_file("org/example/Main.class", options).unwrap();
        let bytes = jar.finish().unwrap().into_inner();
        let info = inspect(&bytes, "org.example.Other").unwrap();
        assert_eq!(info.main_class.as_deref(), Some("org.example.Main"));
        assert_eq!(info.class_found, Some(false));
        assert_eq!(
            inspect(&bytes, "org.example.Main").unwrap().class_found,
            Some(true)
        );
        assert!(inspect(b"invalid", "").is_err());
    }
}
