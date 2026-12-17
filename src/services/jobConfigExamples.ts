export const starters = ["PySpark", "Spark JAR", "Minimal", "Blank JSON"] as const;
export type Starter = typeof starters[number];

export function defaultExamplePayload(kind: Starter = "PySpark", releaseLabel = "emr-7.2.0-latest") {
  if (kind === "Blank JSON") return "{}";
  const jar = kind === "Spark JAR";
  const minimal = kind === "Minimal";
  return JSON.stringify({
    name: "${template_name}-${submitUser}-${date:YYYYMMDD_HHmmss}",
    virtualClusterId: "${virtualClusterId}",
    executionRoleArn: "arn:aws:iam::${AWS_ACCOUNT_ID}:role/EMRContainers-JobExecutionRole",
    releaseLabel,
    jobDriver: {
      sparkSubmitJobDriver: {
        entryPoint: jar ? "s3://${region}-bigdata-etl-new/job.jar" : "s3://${region}-bigdata-etl-new/job.py",
        entryPointArguments: minimal ? undefined : [],
        sparkSubmitParameters: minimal ? undefined : jar ? "--class com.example.Main" : ""
      }
    },
    configurationOverrides: minimal ? undefined : {
      monitoringConfiguration: {
        cloudWatchMonitoringConfiguration: {
          logGroupName: "/emr-containers/jobs",
          logStreamNamePrefix: "${date:YYYYMMDD}"
        },
        persistentAppUI: "ENABLED",
        s3MonitoringConfiguration: { logUri: "s3://${region}-bigdata-etl-new/logs/" }
      }
    }
  }, null, 2);
}
