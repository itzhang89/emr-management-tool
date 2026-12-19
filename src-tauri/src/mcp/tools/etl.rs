//! Model-facing subset of Spark configuration and ETLLogger results.
use super::analyze_job_failure::JobRef;
use crate::mcp::sanitize;
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::LazyLock;

static TOTAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)Total jobs:\s*(\d+),\s*success:\s*(\d+),\s*failed:\s*(\d+),\s*skipped:\s*(\d+)",
    )
    .unwrap()
});
static DETAIL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)job name:\s*([\w.-]+)\s+(SUCCESS|FAILURE|SKIPPED)\s+x\s*(\d+)(?:,\s*job id:\s*(\d+))?"
    ).unwrap()
});

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnosis {
    #[serde(skip_serializing_if = "Option::is_none")]
    spark_submit_job_driver: Option<Value>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    application_configuration: Vec<Value>,
    #[serde(skip_serializing_if = "Value::is_null")]
    monitoring_configuration: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    etl_summary: Option<Value>,
}

impl Diagnosis {
    pub(super) fn failed_names(&self) -> Vec<&str> {
        self.etl_summary
            .as_ref()
            .and_then(|summary| summary["jobs"].as_array())
            .into_iter()
            .flatten()
            .filter(|row| row["status"] == "FAILURE")
            .filter_map(|row| row["name"].as_str())
            .collect()
    }
}

// A new summary replaces the previous snapshot. Counts represent executions,
// so repeated business names and backfills must never be deduplicated.
pub fn summary(text: &str) -> Option<Value> {
    let mut failure = None;
    let mut details = Vec::new();
    for line in text.lines().rev() {
        if let Some(error) = line.trim().strip_prefix("error:") {
            failure = Some(error.trim().chars().take(512).collect::<String>());
        }
        if let Some(c) = TOTAL.captures(line) {
            details.reverse();
            let count = |index: usize| c[index].parse::<u64>().ok();
            return Some(
                json!({"total":count(1),"success":count(2),"failed":count(3),
                "skipped":count(4),"jobs":details}),
            );
        }
        if let Some(c) = DETAIL.captures(line) {
            let mut row = json!({"name":c[1],"status":c[2].to_ascii_uppercase(),"runs":c[3].parse::<u64>().ok()});
            if let Some(id) = c.get(4) {
                row["businessJobId"] = json!(id.as_str());
            }
            if let Some(error) = failure.take().filter(|_| row["status"] == "FAILURE") {
                row["error"] = json!(error);
            }
            details.push(row);
        } else if !line.trim().is_empty() && !line.trim().starts_with("error:") {
            failure = None;
        }
    }
    None
}

/// Some log events contain just the header. A missing FAILURE detail is
/// reason to check the other stream, even if the counters are present.
/// Counters may describe executions (backfills) or distinct business jobs.
pub(super) fn complete_summary(text: &str) -> bool {
    let Some(report) = summary(text) else {
        return false;
    };
    let Some(rows) = report["jobs"].as_array() else {
        return false;
    };
    !rows.is_empty()
        && [
            ("success", "SUCCESS"),
            ("failed", "FAILURE"),
            ("skipped", "SKIPPED"),
        ]
        .into_iter()
        .all(|(counter, status)| {
            let runs = rows
                .iter()
                .filter(|row| row["status"] == status)
                .fold(0_u64, |count, row| {
                    count.saturating_add(row["runs"].as_u64().unwrap_or_default())
                });
            report[counter].as_u64().is_some_and(|count| runs >= count)
        })
}

fn safe_conf(key: &str) -> bool {
    matches!(
        key,
        "spark.driver.memory"
            | "spark.executor.memory"
            | "spark.executor.instances"
            | "spark.driver.memoryOverhead"
            | "spark.executor.memoryOverhead"
            | "spark.driver.cores"
            | "spark.executor.cores"
            | "spark.sql.session.timeZone"
            | "spark.sql.shuffle.partitions"
            | "spark.sql.adaptive.enabled"
            | "spark.default.parallelism"
            | "spark.dynamicAllocation.enabled"
            | "spark.dynamicAllocation.minExecutors"
            | "spark.dynamicAllocation.maxExecutors"
            | "spark.dynamicAllocation.initialExecutors"
            | "spark.driver.userClassPathFirst"
            | "spark.executor.userClassPathFirst"
            | "spark.sql.catalogImplementation"
            | "spark.hadoop.hive.metastore.client.factory.class"
            | "spark.log.level"
    )
}

// A JVM options list can contain credentials. Keep only the timezone
// property that the visual template editor sets alongside the Spark session.
fn safe_property<'a>(key: &str, value: &'a str) -> Option<&'a str> {
    if safe_conf(key) {
        Some(value)
    } else if matches!(
        key,
        "spark.driver.extraJavaOptions" | "spark.executor.extraJavaOptions"
    ) {
        value
            .split_whitespace()
            .find(|opt| opt.starts_with("-Duser.timezone="))
    } else {
        None
    }
}

fn spark_options(params: &str) -> Vec<String> {
    // Keep quoted --conf values together and never interpret them as new flags.
    static WORD: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"(?:[^\s'"]+|"[^"]*"|'[^']*')+"#).unwrap());
    let mut words = WORD.find_iter(params).map(|m| m.as_str());
    let mut output = Vec::new();
    while let Some(word) = words.next() {
        let (key, inline) = word
            .split_once('=')
            .map_or((word, None), |(k, v)| (k, Some(v)));
        if !matches!(
            key,
            "--class"
                | "--deploy-mode"
                | "--py-files"
                | "--files"
                | "--jars"
                | "--archives"
                | "--conf"
                | "--driver-memory"
                | "--executor-memory"
                | "--executor-cores"
                | "--driver-cores"
                | "--num-executors"
        ) {
            continue;
        }
        let Some(value) = inline.or_else(|| words.next()) else {
            break;
        };
        let value = value.trim_matches(['\'', '"']);
        if key == "--conf" {
            if let Some((name, v)) = value.split_once('=') {
                if let Some(safe) = safe_property(name, v.trim_matches(['\'', '"'])) {
                    output.push(format!("--conf {name}={safe}"));
                }
            }
        } else {
            output.push(format!("{key} {value}"));
        }
    }
    output
}

static SECRET: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)password|passwd|secret|credential|access[_.-]?key|api[_.-]?key|token|authorization|--(?:auth|pass|pwd|username)\b|bearer\s|private[_. -]?key|signature=|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16}|arn:aws|aws-[0-9a-f]{8}-[0-9a-f-]{27}|jdbc:|://[^/\s]+@"
    ).unwrap()
});

pub fn clean(text: &str, cluster: &str) -> String {
    let mut clean = text
        .lines()
        .map(|line| {
            if SECRET.is_match(line) {
                "[REDACTED]"
            } else {
                line
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    if !cluster.is_empty() {
        clean = clean.replace(cluster, "[CLUSTER]");
    }
    let release = clean.starts_with("emr-")
        && clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'));
    let s3_path = |value: &str| {
        ["s3://", "s3a://", "s3n://"]
            .iter()
            .any(|scheme| value.starts_with(scheme))
    };
    if release
        || clean.starts_with("--class ")
        || s3_path(&clean) && !clean.contains(char::is_whitespace)
        || ["--jars ", "--py-files "]
            .iter()
            .any(|flag| clean.strip_prefix(flag).is_some_and(s3_path))
    {
        return sanitize::identifier(&clean);
    }
    if let Some((key, value)) = clean
        .strip_prefix("--conf ")
        .and_then(|kv| kv.split_once('='))
    {
        if safe_property(key, value).is_some() {
            let value = if key.ends_with(".class") {
                sanitize::identifier(value)
            } else {
                sanitize::sanitize(value)
            };
            return format!("--conf {key}={value}");
        }
    }
    sanitize::sanitize(&clean)
}

/// Keep the latest evidence. Redact the entire match before shortening it
/// so a split credential or virtual cluster ID can never bypass masking.
pub(super) fn clean_tail(text: &str, cluster: &str, limit: usize, truncated: &mut bool) -> String {
    let clean = clean(text, cluster);
    let Some((index, _)) = clean.char_indices().rev().nth(limit.saturating_sub(1)) else {
        return clean;
    };
    if index == 0 {
        return clean;
    }
    *truncated = true;
    format!("[truncated] {}", &clean[index..])
}

// Keep file references usable by the next tool. Only source snippets are free text.
pub fn clean_workspace(result: &mut Value, cluster: &str) {
    if let Some(lines) = result.get_mut("lines").and_then(Value::as_array_mut) {
        for line in lines {
            if let Value::String(text) = line {
                *text = clean(text, cluster);
            }
        }
    }
    if let Some(rows) = result.get_mut("matches").and_then(Value::as_array_mut) {
        for row in rows {
            if let Some(Value::String(text)) = row.get_mut("text") {
                *text = clean(text, cluster);
            }
        }
    }
}

// Project only the selected fields, cleaning values rather than applying
// hostname rules to a serialized JSON document (which destroys Spark keys).
fn clean_values(value: &mut Value, cluster: &str) {
    match value {
        Value::Object(fields) => {
            for field in fields.values_mut() {
                clean_values(field, cluster);
            }
        }
        Value::Array(items) => {
            for item in items {
                clean_values(item, cluster);
            }
        }
        Value::String(text) => *text = clean(text, cluster),
        _ => {}
    }
}

pub fn diagnose(job: &JobRef, text: &str, status: &Value) -> Diagnosis {
    let mut driver = job
        .driver
        .as_ref()
        .filter(|d| d["type"] == "sparkSubmit")
        .map(|d| {
            let mut result = json!({});
            if let Some(entry) = d["entryPoint"].as_str() {
                result["entryPoint"] = json!(entry);
            }
            if let Some(args) = d["entryPointArguments"].as_array() {
                let mut hide_next = false;
                let mut safe = Vec::new();
                for arg in args.iter().filter_map(Value::as_str) {
                    let secret = SECRET.is_match(arg);
                    safe.push(if hide_next || secret {
                        "[REDACTED]"
                    } else {
                        arg
                    });
                    hide_next = secret && arg.starts_with('-') && !arg.contains('=');
                }
                result["entryPointArguments"] = json!(safe);
                let mut names = Vec::new();
                let mut args = safe.iter().copied();
                while let Some(arg) = args.next() {
                    if let Some(value) = arg.strip_prefix("--names=").or_else(|| {
                        if arg == "--names" {
                            args.next()
                        } else {
                            None
                        }
                    }) {
                        names.extend(value.split(',').map(str::trim).filter(|v| !v.is_empty()));
                    }
                }
                if !names.is_empty() {
                    result["executionOrder"] = json!(names);
                }
            }
            if let Some(params) = d["sparkSubmitParameters"].as_str() {
                let options = spark_options(params);
                if !options.is_empty() {
                    result["sparkSubmitParameters"] = json!(options);
                }
            }
            result
        });
    let mut groups = Vec::new();
    if let Some(config) = job.application.as_ref().and_then(Value::as_array) {
        for group in config {
            let Some(props) = group["properties"].as_object() else {
                continue;
            };
            let safe = props
                .iter()
                .filter_map(|(k, v)| Some((k.clone(), json!(safe_property(k, v.as_str()?)?))))
                .collect::<serde_json::Map<_, _>>();
            if !safe.is_empty() {
                groups.push(json!({"classification":group["classification"],"properties":safe}));
            }
        }
    }
    let mut etl_summary = summary(text);
    for value in driver
        .iter_mut()
        .chain(groups.iter_mut())
        .chain(etl_summary.iter_mut())
    {
        clean_values(value, &job.virtual_cluster_id);
    }
    Diagnosis {
        spark_submit_job_driver: driver,
        application_configuration: groups,
        monitoring_configuration: status.clone(),
        etl_summary,
    }
}

/// Fit the diagnostic payload into the model's context as a complete JSON
/// value. Repeated log text is expendable before job outcomes and SQL lines.
pub(crate) fn fit_report(report: &mut Value, limit: usize) {
    let fits = |value: &Value| value.to_string().chars().count() <= limit;
    if fits(report) {
        return;
    }
    report["truncated"] = json!(true);
    for path in [
        "/controllerEvidence/rawLogs",
        "/evidence/rawLogs",
        "/controllerEvidence/tracebacks",
        "/evidence/tracebacks",
        "/controllerEvidence/errorTail",
        "/evidence/errorTail",
        "/sparkSubmitJobDriver/entryPointArguments",
        "/sparkSubmitJobDriver/sparkSubmitParameters",
        "/sparkSubmitJobDriver/executionOrder",
    ] {
        if let Some(field) = report.pointer_mut(path) {
            *field = if field.is_array() {
                json!([])
            } else {
                json!("")
            };
            if fits(report) {
                return;
            }
        }
    }
    if let Some(rows) = report
        .pointer_mut("/etlSummary/jobs")
        .and_then(Value::as_array_mut)
    {
        rows.retain(|row| row["status"] == "FAILURE");
        if fits(report) {
            return;
        }
    }
    // Pathological inputs (for example, a huge number of business failures).
    // Report incomplete data explicitly rather than cutting a JSON string.
    let mut failed = report["etlSummary"]["jobs"].take();
    if let Some(rows) = failed.as_array_mut() {
        rows.truncate(8);
        rows.retain(|row| row.to_string().len() <= 2048);
    }
    *report = json!({
        "job": {"id": report["job"]["id"], "state": report["job"]["state"]},
        "etlSummary": {"jobs": failed}, "truncated": true,
        "note":"Diagnosis too large. Use focused log reads to verify individual failures."
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_dotted_identifiers_but_only_includes_allowed_spark_values() {
        let job = JobRef {
            driver: Some(json!({
                "type": "sparkSubmit",
                "entryPoint": "s3a://some-private-bucket/job/spark-1.0.0-SNAPSHOT.jar",
                "entryPointArguments": ["--names","first,first,second","--auth","hidden-value"],
                "sparkSubmitParameters": concat!(
                    "--class com.example.etl.ExecuteJobMain ",
                    "--conf spark.executor.extraJavaOptions=\"-Duser.timezone=Asia/Shanghai -Dpassword=hidden-value\" ",
                    "--conf 'spark.executor.memory=3G' --conf spark.hadoop.fs.s3a.access.key=hidden-value"
                )
            })),
            ..Default::default()
        };
        let output = json!(diagnose(&job, "", &json!({})));
        assert!(!output.to_string().contains("hidden-value"));
        assert!(!output.to_string().contains("some-private-bucket"));
        let driver = &output["sparkSubmitJobDriver"];
        assert!(driver["entryPoint"]
            .as_str()
            .unwrap()
            .ends_with("/spark-1.0.0-SNAPSHOT.jar"));
        assert_eq!(
            driver["executionOrder"],
            json!(["first", "first", "second"])
        );
        assert_eq!(
            driver["sparkSubmitParameters"],
            json!([
                "--class com.example.etl.ExecuteJobMain",
                "--conf spark.executor.extraJavaOptions=-Duser.timezone=Asia/Shanghai",
                "--conf spark.executor.memory=3G"
            ])
        );
        assert!(clean("host.name.example.com", "").contains("[HOSTNAME]"));
    }

    #[test]
    fn oversized_diagnostics_preserve_failures_and_valid_json() {
        let mut report = json!({
            "job":{"id":"job-a"},
            "etlSummary":{"jobs":[{"name":"my__job","status":"FAILURE"}]},
            "evidence":{"rawLogs":"问题".repeat(100_000),"tracebacks":["t".repeat(30_000)]}
        });
        fit_report(&mut report, 48_000);
        assert_eq!(report["truncated"], true);
        assert_eq!(report["etlSummary"]["jobs"][0]["name"], "my__job");
        assert!(report.to_string().chars().count() <= 48_000);
    }

    #[test]
    fn a_header_or_success_only_is_not_enough_for_a_failure() {
        let header = "Total jobs: 2, success: 1, failed: 1, skipped: 0";
        assert!(!complete_summary(header));
        let missing = format!("{header}\njob name: a SUCCESS x 3");
        assert!(!complete_summary(&missing));
        assert!(complete_summary(&format!(
            "{missing}\njob name: b FAILURE x 1, job id: 22"
        )));
    }

    #[test]
    fn keeps_latest_serial_results_and_counts() {
        let text = concat!(
            "Total jobs: 1, success: 1, failed: 0, skipped: 0\njob name: old SUCCESS x 1\n",
            "26/12/18 23:15:30 INFO ETLLogger: \nTotal jobs: 3, success: 2, failed: 1, skipped: 0\nDetails:\n",
            "job name: smartcar__request SUCCESS x 4\njob name: smartcar__download SUCCESS x 1\n",
            "job name: smartcar__custom_booking_5 FAILURE x 1, job id: 529779\n",
            " error: java.lang.reflect.InvocationTargetException"
        );
        let report = summary(text).unwrap();
        assert_eq!(report["jobs"][0]["runs"], 4);
        assert_eq!(report["jobs"][2]["businessJobId"], "529779");
        assert_eq!(report["jobs"][2]["name"], "smartcar__custom_booking_5");
        assert_eq!(report["jobs"].as_array().unwrap().len(), 3);
        assert_eq!(report["failed"], 1);
        assert_eq!(
            report["jobs"][2]["error"],
            "java.lang.reflect.InvocationTargetException"
        );
    }
}
