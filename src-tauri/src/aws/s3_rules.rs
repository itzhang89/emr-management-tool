const EDITABLE_EXTENSIONS: &[&str] = &[
    "sql",
    "yaml",
    "yml",
    "json",
    "conf",
    "properties",
    "txt",
    "scala",
    "sc",
    "csv",
    "py",
    "ini",
    "cfg",
    "config",
    "cnf",
    "toml",
    "env",
    "xml",
    "jsonl",
    "ndjson",
    "jsonc",
    "tsv",
    "md",
    "markdown",
    "rst",
    "sh",
    "bash",
    "zsh",
    "hql",
    "hive",
    "java",
    "js",
    "ts",
    "r",
    "pyspark",
    "gradle",
    "sbt",
    "sqltemplate",
    "hocon",
];
const EDITOR_LIMIT_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct S3ObjectEditability {
    pub editable: bool,
    pub previewable: bool,
    pub reason: Option<String>,
}

pub fn s3_object_editability(key: &str, size: u64) -> S3ObjectEditability {
    let extension = key
        .rsplit('/')
        .next()
        .and_then(|file_name| {
            file_name
                .rsplit_once('.')
                .map(|(_, extension)| extension.to_lowercase())
        })
        .unwrap_or_default();

    if !EDITABLE_EXTENSIONS.contains(&extension.as_str()) {
        return S3ObjectEditability {
            editable: false,
            previewable: false,
            reason: Some("File type is read-only.".to_string()),
        };
    }

    if size > EDITOR_LIMIT_BYTES {
        return S3ObjectEditability {
            editable: false,
            previewable: true,
            reason: Some("File is larger than the 5 MB editor limit.".to_string()),
        };
    }

    S3ObjectEditability {
        editable: true,
        previewable: true,
        reason: None,
    }
}

#[cfg(test)]
mod tests {
    use super::s3_object_editability;

    #[test]
    fn common_text_files() {
        for ext in [
            "properties",
            "PROPERTIES",
            "ini",
            "toml",
            "xml",
            "jsonl",
            "sh",
            "hql",
        ] {
            assert!(s3_object_editability(&format!("config/job.{ext}"), 15).editable);
        }
    }

    #[test]
    fn allows_documented_text_extensions() {
        let result = s3_object_editability("scripts/query.sql", 1024);

        assert!(result.editable);
        assert!(result.previewable);
        assert!(result.reason.is_none());

        let scala = s3_object_editability("src/Main.scala", 1024);
        assert!(scala.editable);
        assert!(scala.previewable);
        assert!(scala.reason.is_none());

        let sc = s3_object_editability("src/Lib.sc", 1024);
        assert!(sc.editable);
        assert!(sc.previewable);
        assert!(sc.reason.is_none());

        let csv = s3_object_editability("data/dataset.csv", 1024);
        assert!(csv.editable);
        assert!(csv.previewable);
        assert!(csv.reason.is_none());

        let py = s3_object_editability("scripts/job.py", 1024);
        assert!(py.editable);
        assert!(py.previewable);
        assert!(py.reason.is_none());
    }

    #[test]
    fn rejects_read_only_archive_extensions() {
        let result = s3_object_editability("jars/app.jar", 1024);

        assert!(!result.editable);
        assert!(!result.previewable);
    }

    #[test]
    fn large_text_file_is_preview_only() {
        let result = s3_object_editability("logs/app.txt", 6 * 1024 * 1024);

        assert!(!result.editable);
        assert!(result.previewable);
        assert_eq!(
            result.reason.as_deref(),
            Some("File is larger than the 5 MB editor limit.")
        );
    }
}
