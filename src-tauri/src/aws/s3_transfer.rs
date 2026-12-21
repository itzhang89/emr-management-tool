pub mod objects;

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    Move,
    Rename,
    Copy,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Verification {
    Quick,
    #[default]
    Detailed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictDecision {
    Skip,
    Overwrite,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRequest {
    pub account_id: String,
    pub operation: Operation,
    pub source: Location,
    pub target_bucket: String,
    pub parent_prefix: String,
    pub name: Option<String>,
    #[serde(default)]
    pub keep_both: bool,
    #[serde(default)]
    pub detailed_verification: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    pub bucket: String,
    pub key: String,
}

impl Location {
    pub fn overlaps(&self, other: &Self) -> bool {
        self.bucket == other.bucket
            && (self.key == other.key
                || (self.key.ends_with('/') && other.key.starts_with(&self.key))
                || (other.key.ends_with('/') && self.key.starts_with(&other.key)))
    }

    pub fn with_key(&self, key: &str) -> Self {
        Self {
            bucket: self.bucket.clone(),
            key: key.to_owned(),
        }
    }
}

pub fn parent(key: &str) -> &str {
    let path = key.strip_suffix('/').unwrap_or(key);
    path.rfind('/').map_or("", |index| &path[..=index])
}

fn name(key: &str) -> &str {
    key.strip_suffix('/')
        .unwrap_or(key)
        .rsplit('/')
        .next()
        .unwrap_or("")
}

pub fn checked_key(key: String) -> AppResult<String> {
    if key.is_empty() || key.len() > 1024 {
        return Err(AppError::validation(
            "S3 object keys must contain 1–1,024 UTF-8 bytes.",
        ));
    }
    Ok(key)
}

impl TransferRequest {
    pub fn target(&self, collision: u32) -> AppResult<Location> {
        for bucket in [&self.source.bucket, &self.target_bucket] {
            if bucket.trim().is_empty() || bucket.ends_with("--x-s3") || bucket.contains(['/', ':'])
            {
                return Err(AppError::validation(
                    "Select a general-purpose S3 bucket in this AWS account.",
                ));
            }
        }
        checked_key(self.source.key.clone())?;
        let folder = self.operation != Operation::Copy;
        if folder != self.source.key.ends_with('/') || name(&self.source.key).is_empty() {
            return Err(AppError::validation(
                "Select a valid source folder or file.",
            ));
        }
        if !self.parent_prefix.is_empty() && !self.parent_prefix.ends_with('/') {
            return Err(AppError::validation("Select a destination parent folder."));
        }
        let original = name(&self.source.key);
        let selected = self.name.as_deref().unwrap_or(original);
        if self.operation == Operation::Rename
            && (self.source.bucket != self.target_bucket
                || self.parent_prefix != parent(&self.source.key)
                || selected == original)
        {
            return Err(AppError::validation(
                "Rename requires a different name in the original parent folder.",
            ));
        }
        if folder
            && (selected.trim().is_empty()
                || selected.contains('/')
                || matches!(selected, "." | ".."))
        {
            return Err(AppError::validation(
                "Enter a folder name without slashes. '.' and '..' are reserved.",
            ));
        }
        if !folder && self.name.is_some() {
            return Err(AppError::validation(
                "Use Keep both to choose an unused file name.",
            ));
        }

        let selected = if collision == 0 {
            selected.to_owned()
        } else {
            alternate_name(original, collision)
        };
        let target = Location {
            bucket: self.target_bucket.clone(),
            key: checked_key(format!(
                "{}{selected}{}",
                self.parent_prefix,
                if folder { "/" } else { "" }
            ))?,
        };
        if folder && self.source.overlaps(&target) {
            return Err(AppError::validation(
                "Source and destination folders overlap.",
            ));
        }
        Ok(target)
    }
}

fn alternate_name(name: &str, index: u32) -> String {
    match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() && !extension.is_empty() => {
            format!("{stem} ({index}).{extension}")
        }
        _ => format!("{name} ({index})"),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub id: String,
    pub owner: String,
    pub operation: Operation,
    pub source: Location,
    pub target: Location,
    pub source_region: String,
    pub target_region: String,
    pub example_source: String,
    pub example_target: String,
    pub total: i64,
    pub bytes: i64,
    pub stream_bytes: Option<i64>,
    #[serde(default)]
    pub verification: Verification,
    #[serde(default)]
    pub conflict_decision: Option<ConflictDecision>,
    #[serde(default)]
    pub skip_object_errors: bool,
    #[serde(default)]
    pub encryption_risk_rank: u8,
    #[serde(default)]
    pub approved_encryption_rank: Option<u8>,
    pub settings: BucketSettings,
    pub source_versioning: Option<String>,
    pub weaker_encryption: bool,
    pub kms: bool,
    pub archive_restore: bool,
    pub target_marker: Option<objects::Identity>,
}

impl Review {
    pub fn overlaps(&self, other: &Self) -> bool {
        [&self.source, &self.target]
            .into_iter()
            .any(|location| location.overlaps(&other.source) || location.overlaps(&other.target))
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketSettings {
    pub versioning: Option<String>,
    pub object_lock: Option<String>,
    pub policy: Option<String>,
    pub acl: Option<String>,
    pub public_access: Option<bool>,
    pub ownership: Option<String>,
    pub encryption: Option<Encryption>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Encryption {
    pub algorithm: String,
    pub key: Option<String>,
    pub bucket_key: Option<bool>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_with_new_name_and_keeps_similar_prefixes_separate() {
        let source = Location {
            bucket: "demo".into(),
            key: "smartcar/data/".into(),
        };
        let mut request = TransferRequest {
            account_id: "a".into(),
            operation: Operation::Move,
            source,
            target_bucket: "demo".into(),
            parent_prefix: "data/".into(),
            name: None,
            keep_both: false,
            detailed_verification: false,
        };
        assert_eq!(request.target(0).unwrap().key, "data/data/");
        request.name = Some("smartcar".into());
        assert_eq!(request.target(0).unwrap().key, "data/smartcar/");
        assert!(!request
            .source
            .overlaps(&request.source.with_key("smartcar/data2/")));
        request.parent_prefix = "smartcar/data/child/".into();
        assert!(request.target(0).is_err());
    }

    #[test]
    fn handles_file_extensions_and_byte_limit() {
        assert_eq!(alternate_name("数据 集.csv", 2), "数据 集 (2).csv");
        assert_eq!(alternate_name(".env", 1), ".env (1)");
        assert!(checked_key("键".repeat(342)).is_err());
    }
}
