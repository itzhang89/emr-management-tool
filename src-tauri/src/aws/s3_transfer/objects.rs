use super::{BucketSettings, Encryption, Location};
use crate::error::{AppError, AppResult};
use aws_sdk_s3::error::ProvideErrorMetadata;
use aws_sdk_s3::operation::head_object::HeadObjectOutput;
use aws_sdk_s3::types::{
    ChecksumAlgorithm, ChecksumMode, ChecksumType, CompletedMultipartUpload, CompletedPart,
    EncodingType, MetadataDirective, RestoreRequest, ServerSideEncryption, StorageClass,
    TaggingDirective,
};
use aws_sdk_s3::Client;
use aws_smithy_types::DateTime;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use tokio_util::sync::CancellationToken;

pub const COPY_LIMIT: i64 = 5 * 1024 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    pub etag: String,
    pub size: i64,
    pub modified: (i64, u32),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Identity {
    pub snapshot: Snapshot,
    pub version: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Checksum {
    algorithm: String,
    value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Metadata {
    custom: BTreeMap<String, String>,
    cache_control: Option<String>,
    content_disposition: Option<String>,
    content_encoding: Option<String>,
    content_language: Option<String>,
    content_type: Option<String>,
    expires: Option<String>,
    redirect: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Object {
    pub identity: Identity,
    metadata: Metadata,
    tags: BTreeMap<String, String>,
    storage: String,
    pub encryption: Encryption,
    checksum: Option<Checksum>,
}

impl Object {
    fn direct_checksum(&self) -> Option<&Checksum> {
        self.checksum.as_ref().filter(|checksum| {
            self.identity.snapshot.size <= COPY_LIMIT
                || matches!(
                    checksum.algorithm.as_str(),
                    "CRC32" | "CRC32C" | "CRC64NVME"
                )
        })
    }

    pub fn streams(&self) -> bool {
        self.direct_checksum().is_none()
    }

    pub fn archive_restore(&self) -> bool {
        self.streams() && matches!(self.storage.as_str(), "GLACIER" | "DEEP_ARCHIVE")
    }
}

pub struct Bucket {
    pub client: Client,
    pub owner: String,
    pub name: String,
}

impl Bucket {
    pub async fn scan(&self, prefix: &str) -> AppResult<BTreeMap<String, Snapshot>> {
        let mut entries = BTreeMap::new();
        let mut token = None;
        let mut seen = HashSet::new();
        loop {
            let page = self
                .client
                .list_objects_v2()
                .bucket(&self.name)
                .expected_bucket_owner(&self.owner)
                .prefix(prefix)
                .encoding_type(EncodingType::Url)
                .set_continuation_token(token)
                .send()
                .await
                .map_err(|error| AppError::aws_sdk("s3", error))?;
            for item in page.contents() {
                let encoded = required(item.key(), "object key")?;
                let key =
                    urlencoding::decode(encoded).map_err(|error| AppError::aws("s3", error))?;
                let snapshot = Snapshot {
                    etag: required(item.e_tag(), "object ETag")?.to_owned(),
                    size: required(item.size(), "object size")?,
                    modified: timestamp(required(
                        item.last_modified(),
                        "object modification time",
                    )?),
                };
                if !key.starts_with(prefix) || entries.insert(key.into_owned(), snapshot).is_some()
                {
                    return Err(AppError::validation(
                        "S3 returned an inconsistent object listing.",
                    ));
                }
            }
            token = page
                .next_continuation_token()
                .filter(|token| !token.is_empty())
                .map(str::to_owned);
            match token.as_ref() {
                Some(value) if seen.insert(value.clone()) => {}
                None if page.is_truncated() != Some(true) => return Ok(entries),
                _ => {
                    return Err(AppError::validation(
                        "S3 returned an incomplete object listing.",
                    ))
                }
            }
        }
    }

    pub async fn head(&self, key: &str, checksum: bool) -> AppResult<Option<HeadObjectOutput>> {
        let result = self
            .client
            .head_object()
            .bucket(&self.name)
            .key(key)
            .expected_bucket_owner(&self.owner)
            .set_checksum_mode(checksum.then_some(ChecksumMode::Enabled))
            .send()
            .await;
        match result {
            Ok(head) => Ok(Some(head)),
            Err(error)
                if error
                    .raw_response()
                    .is_some_and(|r| r.status().as_u16() == 404) =>
            {
                Ok(None)
            }
            Err(error)
                if error
                    .raw_response()
                    .is_some_and(|r| r.status().as_u16() == 400) =>
            {
                Err(AppError::validation(format!(
                    "S3 could not inspect {key}. Objects encrypted with SSE-C are unsupported."
                )))
            }
            Err(error) => Err(AppError::aws_sdk("s3", error)),
        }
    }

    async fn tags(&self, key: &str, version: Option<&str>) -> AppResult<BTreeMap<String, String>> {
        let result = self
            .client
            .get_object_tagging()
            .bucket(&self.name)
            .key(key)
            .expected_bucket_owner(&self.owner)
            .set_version_id(version.map(str::to_owned))
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        Ok(result
            .tag_set()
            .iter()
            .map(|tag| (tag.key().to_owned(), tag.value().to_owned()))
            .collect())
    }

    pub async fn inspect(&self, key: &str, check_lock: bool) -> AppResult<Object> {
        self.inspect_for_transfer(key, check_lock, true).await
    }

    pub async fn inspect_for_transfer(
        &self,
        key: &str,
        check_lock: bool,
        detailed: bool,
    ) -> AppResult<Object> {
        let head = self
            .head(key, detailed)
            .await?
            .ok_or_else(|| AppError::validation(format!("Source object disappeared: {key}")))?;
        let identity = identity(&head)?;
        let storage = head
            .storage_class()
            .map_or("STANDARD", |class| class.as_str())
            .to_owned();
        if (matches!(storage.as_str(), "GLACIER" | "DEEP_ARCHIVE")
            || head.archive_status().is_some())
            && !head
                .restore()
                .is_some_and(|restore| restore.contains("ongoing-request=\"false\""))
        {
            return Err(AppError::validation(format!(
                "Restore the archived object before transferring: {key}"
            )));
        }
        if head.sse_customer_algorithm().is_some() {
            return Err(AppError::validation(format!("SSE-C is unsupported: {key}")));
        }
        if head.missing_meta().unwrap_or_default() != 0 {
            return Err(AppError::validation(format!(
                "S3 did not return all metadata for {key}."
            )));
        }
        if check_lock {
            self.check_unlocked(key, &identity).await?;
        }
        let tags = if detailed || identity.snapshot.size > COPY_LIMIT {
            self.tags(key, identity.version.as_deref()).await?
        } else {
            BTreeMap::new()
        };
        Ok(Object {
            identity,
            metadata: metadata(&head),
            tags,
            storage,
            encryption: encryption(&head),
            checksum: full_checksum(&head),
        })
    }

    pub async fn check_unlocked(&self, key: &str, identity: &Identity) -> AppResult<()> {
        let version = identity.version.clone();
        let (retention, hold) = tokio::join!(
            self.client
                .get_object_retention()
                .bucket(&self.name)
                .key(key)
                .expected_bucket_owner(&self.owner)
                .set_version_id(version.clone())
                .send(),
            self.client
                .get_object_legal_hold()
                .bucket(&self.name)
                .key(key)
                .expected_bucket_owner(&self.owner)
                .set_version_id(version)
                .send(),
        );
        let retained = match retention {
            Ok(output) => output
                .retention()
                .and_then(|r| r.retain_until_date())
                .is_some_and(|date| date.secs() > chrono::Utc::now().timestamp()),
            Err(error) if missing_lock(error.code()) => false,
            Err(error) => return Err(AppError::aws_sdk("s3", error)),
        };
        let held = match hold {
            Ok(output) => output
                .legal_hold()
                .and_then(|hold| hold.status())
                .is_some_and(|status| status.as_str() == "ON"),
            Err(error) if missing_lock(error.code()) => false,
            Err(error) => return Err(AppError::aws_sdk("s3", error)),
        };
        if retained || held {
            return Err(AppError::validation(format!(
                "Object Lock retention or legal hold applies to {key}."
            )));
        }
        Ok(())
    }

    pub async fn versioning(&self) -> Option<String> {
        self.client
            .get_bucket_versioning()
            .bucket(&self.name)
            .expected_bucket_owner(&self.owner)
            .send()
            .await
            .ok()
            .map(|result| {
                result
                    .status()
                    .map_or("Disabled", |status| status.as_str())
                    .to_owned()
            })
    }

    pub async fn object_lock(&self) -> Option<String> {
        match self
            .client
            .get_object_lock_configuration()
            .bucket(&self.name)
            .expected_bucket_owner(&self.owner)
            .send()
            .await
        {
            Ok(response) => Some(
                match response.object_lock_configuration() {
                    Some(config)
                        if config
                            .rule()
                            .and_then(|rule| rule.default_retention())
                            .is_some() =>
                    {
                        "Default retention"
                    }
                    Some(config) if config.object_lock_enabled().is_some() => "Enabled",
                    _ => "Disabled",
                }
                .to_owned(),
            ),
            Err(error) if missing_lock(error.code()) => Some("Disabled".to_owned()),
            Err(_) => None,
        }
    }

    pub async fn settings(&self) -> BucketSettings {
        let (versioning, object_lock, policy, status, acl, ownership, encryption) = tokio::join!(
            self.versioning(),
            self.object_lock(),
            self.client
                .get_bucket_policy()
                .bucket(&self.name)
                .expected_bucket_owner(&self.owner)
                .send(),
            self.client
                .get_bucket_policy_status()
                .bucket(&self.name)
                .expected_bucket_owner(&self.owner)
                .send(),
            self.client
                .get_bucket_acl()
                .bucket(&self.name)
                .expected_bucket_owner(&self.owner)
                .send(),
            self.client
                .get_bucket_ownership_controls()
                .bucket(&self.name)
                .expected_bucket_owner(&self.owner)
                .send(),
            self.client
                .get_bucket_encryption()
                .bucket(&self.name)
                .expected_bucket_owner(&self.owner)
                .send(),
        );
        let public_policy = match status {
            Ok(result) => result.policy_status().and_then(|policy| policy.is_public()),
            Err(error) if error.code() == Some("NoSuchBucketPolicy") => Some(false),
            Err(_) => None,
        };
        let policy = match policy {
            Ok(result) => result.policy().map(|text| {
                {
                    if text.contains("s3:if-none-match") || text.contains("s3:if-match") {
                        "Conditional writes required"
                    } else {
                        "Present"
                    }
                }
                .to_owned()
            }),
            Err(error) if error.code() == Some("NoSuchBucketPolicy") => Some("None".to_owned()),
            Err(_) => None,
        };
        let public_acl = acl.ok().map(|acl| {
            acl.grants().iter().any(|grant| {
                grant
                    .grantee()
                    .and_then(|grantee| grantee.uri())
                    .is_some_and(|uri| {
                        uri.ends_with("/AllUsers") || uri.ends_with("/AuthenticatedUsers")
                    })
            })
        });
        let ownership = ownership.ok().and_then(|result| {
            Some(
                result
                    .ownership_controls()?
                    .rules()
                    .first()?
                    .object_ownership()
                    .as_str()
                    .to_owned(),
            )
        });
        let public_access = match (public_policy, public_acl) {
            (Some(true), _) | (_, Some(true)) => Some(true),
            (Some(false), Some(false)) => Some(false),
            _ => None,
        };
        let encryption = match encryption {
            Ok(output) => output
                .server_side_encryption_configuration()
                .and_then(|config| config.rules().first())
                .and_then(|rule| {
                    let default = rule.apply_server_side_encryption_by_default()?;
                    Some(Encryption {
                        algorithm: default.sse_algorithm().as_str().to_owned(),
                        key: default.kms_master_key_id().map(str::to_owned),
                        bucket_key: rule.bucket_key_enabled(),
                    })
                }),
            Err(error)
                if error.code() == Some("ServerSideEncryptionConfigurationNotFoundError") =>
            {
                Some(Encryption {
                    algorithm: "AES256".to_owned(),
                    key: None,
                    bucket_key: None,
                })
            }
            Err(_) => None,
        };
        BucketSettings {
            versioning,
            object_lock,
            policy,
            ownership,
            public_access,
            encryption,
            acl: public_acl.map(|public| {
                if public {
                    "Public grants"
                } else {
                    "No public grants"
                }
                .to_owned()
            }),
        }
    }

    async fn restore_for_verification(&self, key: &str, head: &HeadObjectOutput) -> AppResult<()> {
        let restore = head.restore().unwrap_or_default();
        if restore.contains("ongoing-request=\"false\"") {
            return Ok(());
        }
        if !restore.contains("ongoing-request=\"true\"") {
            let mut request = self
                .client
                .restore_object()
                .bucket(&self.name)
                .key(key)
                .expected_bucket_owner(&self.owner)
                .set_version_id(head.version_id().map(str::to_owned));
            if head.archive_status().is_none() {
                request = request.restore_request(RestoreRequest::builder().days(1).build());
            }
            match request.send().await {
                Ok(_) => {}
                Err(error) if error.code() == Some("RestoreAlreadyInProgress") => {}
                Err(error) => return Err(AppError::aws_sdk("s3", error)),
            }
        }
        Err(AppError::validation(format!("S3 is restoring the archived destination for verification. Resume when it is available: {key}")))
    }

    pub async fn abort(&self, key: &str, upload_id: &str) -> AppResult<()> {
        match self
            .client
            .abort_multipart_upload()
            .bucket(&self.name)
            .key(key)
            .upload_id(upload_id)
            .expected_bucket_owner(&self.owner)
            .send()
            .await
        {
            Ok(_) => Ok(()),
            Err(error) if error.code() == Some("NoSuchUpload") => Ok(()),
            Err(error) => Err(AppError::aws_sdk("s3", error)),
        }
    }

    async fn hash(
        &self,
        key: &str,
        identity: &Identity,
        cancel: &CancellationToken,
    ) -> AppResult<[u8; 32]> {
        // Read the current object so verification cannot accept a version that has been replaced.
        let output = self
            .client
            .get_object()
            .bucket(&self.name)
            .key(key)
            .expected_bucket_owner(&self.owner)
            .if_match(&identity.snapshot.etag)
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        if output.version_id() != identity.version.as_deref()
            || output.last_modified().map(timestamp) != Some(identity.snapshot.modified)
        {
            return Err(AppError::validation(format!(
                "Object changed before streaming verification: {key}"
            )));
        }
        let mut body = output.body;
        let mut digest = Sha256::new();
        loop {
            let chunk = tokio::select! {
                _ = cancel.cancelled() => return Err(cancelled()),
                chunk = body.next() => chunk,
            };
            match chunk {
                Some(chunk) => digest.update(chunk.map_err(|error| AppError::aws("s3", error))?),
                None => return Ok(digest.finalize().into()),
            }
        }
    }
}

fn missing_lock(code: Option<&str>) -> bool {
    matches!(
        code,
        Some(
            "ObjectLockConfigurationNotFoundError"
                | "NoSuchObjectLockConfiguration"
                | "NoSuchObjectLockConfigurationException"
        )
    )
}

pub fn required<T>(value: Option<T>, field: &str) -> AppResult<T> {
    value.ok_or_else(|| AppError::validation(format!("S3 omitted {field}.")))
}

fn timestamp(value: &DateTime) -> (i64, u32) {
    (value.secs(), value.subsec_nanos())
}

pub fn identity(head: &HeadObjectOutput) -> AppResult<Identity> {
    Ok(Identity {
        snapshot: Snapshot {
            etag: required(head.e_tag(), "object ETag")?.to_owned(),
            size: required(head.content_length(), "object size")?,
            modified: timestamp(required(head.last_modified(), "object modification time")?),
        },
        version: head.version_id().map(str::to_owned),
    })
}

fn metadata(head: &HeadObjectOutput) -> Metadata {
    Metadata {
        custom: head
            .metadata()
            .into_iter()
            .flatten()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        cache_control: head.cache_control().map(str::to_owned),
        content_disposition: head.content_disposition().map(str::to_owned),
        content_encoding: head.content_encoding().map(str::to_owned),
        content_language: head.content_language().map(str::to_owned),
        content_type: head.content_type().map(str::to_owned),
        expires: head.expires_string().map(str::to_owned),
        redirect: head.website_redirect_location().map(str::to_owned),
    }
}

fn encryption(head: &HeadObjectOutput) -> Encryption {
    Encryption {
        algorithm: head
            .server_side_encryption()
            .map_or("AES256", |value| value.as_str())
            .to_owned(),
        key: head.ssekms_key_id().map(str::to_owned),
        bucket_key: head.bucket_key_enabled(),
    }
}

fn full_checksum(head: &HeadObjectOutput) -> Option<Checksum> {
    if head.checksum_type() != Some(&ChecksumType::FullObject) {
        return None;
    }
    [
        ("CRC64NVME", head.checksum_crc64_nvme()),
        ("CRC32C", head.checksum_crc32_c()),
        ("CRC32", head.checksum_crc32()),
        ("SHA256", head.checksum_sha256()),
        ("SHA1", head.checksum_sha1()),
        ("SHA512", head.checksum_sha512()),
        ("MD5", head.checksum_md5()),
        ("XXHASH64", head.checksum_xxhash64()),
        ("XXHASH3", head.checksum_xxhash3()),
        ("XXHASH128", head.checksum_xxhash128()),
    ]
    .into_iter()
    .find_map(|(algorithm, value)| {
        Some(Checksum {
            algorithm: algorithm.to_owned(),
            value: value?.to_owned(),
        })
    })
}

pub fn cancelled() -> AppError {
    AppError::validation("S3 transfer paused.")
}

fn copy_source(location: &Location) -> String {
    let encoded = location
        .key
        .split('/')
        .map(|part| match part {
            "." => "%2E".to_owned(),
            ".." => "%2E%2E".to_owned(),
            value => urlencoding::encode(value).into_owned(),
        })
        .collect::<Vec<_>>()
        .join("/");
    format!("{}/{encoded}", location.bucket)
}

fn tag_query(tags: &BTreeMap<String, String>) -> Option<String> {
    (!tags.is_empty()).then(|| {
        tags.iter()
            .map(|(key, value)| {
                format!(
                    "{}={}",
                    urlencoding::encode(key),
                    urlencoding::encode(value)
                )
            })
            .collect::<Vec<_>>()
            .join("&")
    })
}

pub struct CopyObject<'a> {
    pub source: &'a Bucket,
    pub target: &'a Bucket,
    pub source_key: &'a str,
    pub target_key: &'a str,
    pub object: &'a Object,
    pub encryption: Option<&'a Encryption>,
    pub overwrite: Option<&'a Identity>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Receipt {
    pub etag: String,
    pub version: Option<String>,
    pub modified_secs: Option<i64>,
}

impl Receipt {
    pub fn matches_snapshot(&self, actual: &Snapshot) -> bool {
        self.etag == actual.etag
            && self
                .modified_secs
                .is_none_or(|secs| actual.modified.0 == secs)
    }

    pub fn matches(&self, actual: &Identity) -> bool {
        self.matches_snapshot(&actual.snapshot) && self.version == actual.version
    }
}

impl CopyObject<'_> {
    fn source_header(&self) -> String {
        copy_source(&Location {
            bucket: self.source.name.clone(),
            key: self.source_key.to_owned(),
        })
    }

    fn sse(&self) -> Option<ServerSideEncryption> {
        self.encryption
            .map(|config| ServerSideEncryption::from(config.algorithm.as_str()))
    }

    fn kms_key(&self) -> Option<String> {
        self.encryption.and_then(|config| config.key.clone())
    }

    fn bucket_key(&self) -> Option<bool> {
        self.encryption
            .filter(|config| config.algorithm == "aws:kms")
            .and_then(|config| config.bucket_key)
    }

    pub async fn single(&self, detailed: bool) -> AppResult<Receipt> {
        let meta = &self.object.metadata;
        let request = self
            .target
            .client
            .copy_object()
            .bucket(&self.target.name)
            .key(self.target_key)
            .expected_bucket_owner(&self.target.owner)
            .expected_source_bucket_owner(&self.source.owner)
            .copy_source(self.source_header())
            .copy_source_if_match(&self.object.identity.snapshot.etag)
            .set_if_none_match(self.overwrite.is_none().then(|| "*".to_owned()))
            .set_if_match(self.overwrite.map(|target| target.snapshot.etag.clone()))
            .storage_class(StorageClass::from(self.object.storage.as_str()))
            .set_server_side_encryption(self.sse())
            .set_ssekms_key_id(self.kms_key())
            .set_bucket_key_enabled(self.bucket_key())
            .set_checksum_algorithm(
                self.object
                    .direct_checksum()
                    .map(|sum| ChecksumAlgorithm::from(sum.algorithm.as_str())),
            )
            .set_website_redirect_location(meta.redirect.clone());
        let output = if detailed {
            let expires = meta.expires.clone();
            request
                .metadata_directive(MetadataDirective::Replace)
                .tagging_directive(TaggingDirective::Replace)
                .set_metadata(Some(meta.custom.clone().into_iter().collect()))
                .set_cache_control(meta.cache_control.clone())
                .set_content_disposition(meta.content_disposition.clone())
                .set_content_encoding(meta.content_encoding.clone())
                .set_content_language(meta.content_language.clone())
                .set_content_type(meta.content_type.clone())
                .set_tagging(tag_query(&self.object.tags))
                .customize()
                .mutate_request(move |request| {
                    if let Some(expires) = &expires {
                        request.headers_mut().insert("expires", expires.clone());
                    }
                })
                .send()
                .await
        } else {
            request
                .metadata_directive(MetadataDirective::Copy)
                .tagging_directive(TaggingDirective::Copy)
                .send()
                .await
        }
        .map_err(|error| AppError::aws_sdk("s3", error))?;
        let copy = required(output.copy_object_result(), "copy result")?;
        Ok(Receipt {
            etag: required(copy.e_tag(), "copied object ETag")?.to_owned(),
            version: output.version_id().map(str::to_owned),
            modified_secs: copy.last_modified().map(DateTime::secs),
        })
    }

    pub async fn begin_multipart(&self) -> AppResult<String> {
        let meta = &self.object.metadata;
        let expires = meta.expires.clone();
        let sum = self.object.direct_checksum();
        let output = self
            .target
            .client
            .create_multipart_upload()
            .bucket(&self.target.name)
            .key(self.target_key)
            .expected_bucket_owner(&self.target.owner)
            .storage_class(StorageClass::from(self.object.storage.as_str()))
            .set_server_side_encryption(self.sse())
            .set_ssekms_key_id(self.kms_key())
            .set_bucket_key_enabled(self.bucket_key())
            .set_checksum_algorithm(sum.map(|sum| ChecksumAlgorithm::from(sum.algorithm.as_str())))
            .set_checksum_type(sum.map(|_| ChecksumType::FullObject))
            .set_metadata(Some(meta.custom.clone().into_iter().collect()))
            .set_cache_control(meta.cache_control.clone())
            .set_content_disposition(meta.content_disposition.clone())
            .set_content_encoding(meta.content_encoding.clone())
            .set_content_language(meta.content_language.clone())
            .set_content_type(meta.content_type.clone())
            .set_website_redirect_location(meta.redirect.clone())
            .set_tagging(tag_query(&self.object.tags))
            .customize()
            .mutate_request(move |request| {
                if let Some(expires) = &expires {
                    request.headers_mut().insert("expires", expires.clone());
                }
            })
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        Ok(required(output.upload_id(), "multipart upload ID")?.to_owned())
    }

    pub async fn finish_multipart(
        &self,
        upload_id: &str,
        cancel: &CancellationToken,
    ) -> AppResult<Receipt> {
        let size = self.object.identity.snapshot.size;
        let part_size = multipart_size(size);
        let mut parts = Vec::new();
        let header = self.source_header();
        for (index, start) in (0..size).step_by(part_size as usize).enumerate() {
            if cancel.is_cancelled() {
                return Err(cancelled());
            }
            let end = (start + part_size).min(size) - 1;
            let number = index as i32 + 1;
            let output = self
                .target
                .client
                .upload_part_copy()
                .bucket(&self.target.name)
                .key(self.target_key)
                .upload_id(upload_id)
                .part_number(number)
                .expected_bucket_owner(&self.target.owner)
                .expected_source_bucket_owner(&self.source.owner)
                .copy_source(&header)
                .copy_source_if_match(&self.object.identity.snapshot.etag)
                .copy_source_range(format!("bytes={start}-{end}"))
                .send()
                .await
                .map_err(|error| AppError::aws_sdk("s3", error))?;
            let part = required(output.copy_part_result(), "multipart copy result")?;
            parts.push(
                CompletedPart::builder()
                    .part_number(number)
                    .e_tag(required(part.e_tag(), "part ETag")?)
                    .set_checksum_crc32(part.checksum_crc32().map(str::to_owned))
                    .set_checksum_crc32_c(part.checksum_crc32_c().map(str::to_owned))
                    .set_checksum_crc64_nvme(part.checksum_crc64_nvme().map(str::to_owned))
                    .build(),
            );
        }
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        let mut operation = self
            .target
            .client
            .complete_multipart_upload()
            .bucket(&self.target.name)
            .key(self.target_key)
            .expected_bucket_owner(&self.target.owner)
            .upload_id(upload_id)
            .set_if_none_match(self.overwrite.is_none().then(|| "*".to_owned()))
            .set_if_match(self.overwrite.map(|target| target.snapshot.etag.clone()))
            .mpu_object_size(size)
            .multipart_upload(
                CompletedMultipartUpload::builder()
                    .set_parts(Some(parts))
                    .build(),
            );
        if let Some(sum) = self.object.direct_checksum() {
            operation = operation.checksum_type(ChecksumType::FullObject);
            operation = match sum.algorithm.as_str() {
                "CRC32" => operation.checksum_crc32(&sum.value),
                "CRC32C" => operation.checksum_crc32_c(&sum.value),
                "CRC64NVME" => operation.checksum_crc64_nvme(&sum.value),
                _ => unreachable!("multipart supports full-object CRC checksums"),
            };
        }
        let output = operation
            .send()
            .await
            .map_err(|error| AppError::aws_sdk("s3", error))?;
        Ok(Receipt {
            etag: required(output.e_tag(), "multipart object ETag")?.to_owned(),
            version: output.version_id().map(str::to_owned),
            modified_secs: None,
        })
    }

    pub async fn has_same_content(
        &self,
        target_head: &HeadObjectOutput,
        cancel: &CancellationToken,
    ) -> AppResult<bool> {
        let target_identity = identity(target_head)?;
        if target_identity.snapshot.size != self.object.identity.snapshot.size {
            return Ok(false);
        }
        if target_identity.snapshot.size == 0 {
            return Ok(true);
        }
        let source_head = self
            .source
            .head(self.source_key, true)
            .await?
            .ok_or_else(|| {
                AppError::validation(
                    "The source object disappeared while comparing the destination.",
                )
            })?;
        if identity(&source_head)? != self.object.identity {
            return Err(AppError::validation(
                "The source object changed while comparing the destination.",
            ));
        }
        if let (Some(source), Some(target)) =
            (full_checksum(&source_head), full_checksum(target_head))
        {
            if source.algorithm == target.algorithm {
                return Ok(source.value == target.value);
            }
        }
        let (source, target) = tokio::try_join!(
            self.source
                .hash(self.source_key, &self.object.identity, cancel),
            self.target.hash(self.target_key, &target_identity, cancel)
        )?;
        Ok(source == target)
    }

    pub async fn verify(
        &self,
        receipt: &Receipt,
        cancel: &CancellationToken,
    ) -> AppResult<Identity> {
        let head = self
            .target
            .head(self.target_key, true)
            .await?
            .ok_or_else(|| {
                AppError::validation(format!("Missing destination object: {}", self.target_key))
            })?;
        let actual = identity(&head)?;
        let data_matches =
            actual.snapshot.size == self.object.identity.snapshot.size && receipt.matches(&actual);
        let settings_match = self.settings_match(&head, &actual).await?;
        if !data_matches || !settings_match {
            return Err(self.mismatch());
        }
        match self.object.direct_checksum() {
            Some(expected) if full_checksum(&head).as_ref() == Some(expected) => {}
            Some(_) => return Err(self.mismatch()),
            None => {
                if matches!(self.object.storage.as_str(), "GLACIER" | "DEEP_ARCHIVE")
                    || head.archive_status().is_some()
                {
                    self.target
                        .restore_for_verification(self.target_key, &head)
                        .await?;
                }
                let (source, target) = tokio::try_join!(
                    self.source
                        .hash(self.source_key, &self.object.identity, cancel),
                    self.target.hash(self.target_key, &actual, cancel)
                )?;
                if source != target {
                    return Err(self.mismatch());
                }
            }
        }
        Ok(actual)
    }

    pub async fn settings_match(
        &self,
        head: &HeadObjectOutput,
        actual: &Identity,
    ) -> AppResult<bool> {
        let actual_encryption = encryption(head);
        let encryption_matches = self.encryption.is_none_or(|expected| {
            expected.algorithm == actual_encryption.algorithm
                && expected.key.as_ref().is_none_or(|key| {
                    actual_encryption.key.as_deref().is_some_and(|actual| {
                        key.contains("alias/")
                            || actual == key
                            || actual.rsplit('/').next() == Some(key)
                    })
                })
        });
        Ok(encryption_matches
            && head
                .storage_class()
                .map_or("STANDARD", |class| class.as_str())
                == self.object.storage
            && metadata(head) == self.object.metadata
            && self
                .target
                .tags(self.target_key, actual.version.as_deref())
                .await?
                == self.object.tags)
    }

    fn mismatch(&self) -> AppError {
        let mut error = AppError::validation(format!(
            "Destination verification failed for {}.",
            self.target_key
        ));
        error.code = "S3TransferVerificationFailed".into();
        error
    }
}

fn multipart_size(size: i64) -> i64 {
    const MIB: i64 = 1024 * 1024;
    (((size + (10_000 * MIB) - 1) / (10_000 * MIB)) * MIB).max(128 * MIB)
}

pub fn rank(algorithm: &str) -> u8 {
    match algorithm {
        "aws:kms:dsse" => 3,
        "aws:kms" => 2,
        _ => 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copy_source_encodes_each_key_segment_once() {
        let location = Location {
            bucket: "bucket".into(),
            key: "目录/./a b%+#.txt".into(),
        };
        assert_eq!(
            copy_source(&location),
            "bucket/%E7%9B%AE%E5%BD%95/%2E/a%20b%25%2B%23.txt"
        );
    }

    #[test]
    fn multipart_respects_part_limit_for_large_objects() {
        let size = COPY_LIMIT * 10_000;
        let part = multipart_size(size);
        assert!(part <= COPY_LIMIT);
        assert!((size + part - 1) / part <= 10_000);
    }
}
