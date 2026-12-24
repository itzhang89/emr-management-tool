import type { TranslationDictionary } from "@/i18n/types";

/**
 * Dashboard, its job-run charts, and the virtual cluster page (including the
 * empty-state hint they share). Keys are the exact English source text.
 */
const dashboard: TranslationDictionary = {
  "Queued": "排队中",
  "History sync": "历史任务同步",
  "Syncing history": "同步历史任务",
  "History synced": "历史任务已同步",
  "History sync failed for {name}": "{name} 历史任务同步失败",
  "The account or region has changed.": "账号或区域已变更。",
  "Waiting to retry": "等待重试",
  "{seconds}s": "{seconds} 秒",
  "Retry in {seconds}s": "{seconds} 秒后重试",
  "Some history is missing": "部分历史数据尚未同步",
  "{count} records processed": "已处理 {count} 条记录",
  "This sync · {percent}%": "本次同步 · {percent}%",
  "Elapsed {minutes}m {seconds}s": "已用 {minutes} 分 {seconds} 秒",
  "Scanning {range}": "正在同步 {range}",
  "You can keep working.": "同步期间可继续操作。",
  "View job history": "查看历史任务",
  // Dashboard KPIs and range control.
  "Select a virtual cluster to view job statistics.": "请选择虚拟集群以查看作业统计。",
  "Running": "运行中",
  "Currently running jobs": "当前正在运行的作业",
  "Success Rate ({days}d)": "成功率（{days} 天）",
  "Completed / (completed + failed)": "已完成 /（已完成 + 失败）",
  "Failed (24h)": "失败（24 小时）",
  "Rolling last 24 hours": "最近 24 小时滚动统计",
  "{days}d": "{days} 天",

  "Latest status": "最近状态",
  "Latest run across all synced dates": "截至当前最近一次同步的运行状态，不受所选日期限制",
  "Latest run: {name} · {time}": "最近一次运行：{name} · {time}",
  "View failures for {name}": "查看 {name} 的失败记录",
  // Job trends.
  "Double-click an hour to view all runs": "双击查看该小时全部作业",
  "Click to select a day · Double-click to view all runs": "单击联动近期作业 · 双击查看当天全部作业",
  "Cancellations": "取消",
  "Succeeded · left axis": "成功 · 左轴",
  "Failed · right axis": "失败 · 右轴",
  "{count} runs": "共 {count} 次",
  "Success rate": "成功率",
  "In progress": "统计中",
  "Today": "今天",
  "No runs in this range.": "所选时间范围内没有作业。",
  "Back to overview": "返回概览",
  "Back to overview (Backspace)": "返回概览（Backspace）",
  "Daily trend": "按日趋势",
  "Daily trend range": "日趋势时间范围",
  "By hour": "按小时",
  "Completed": "已完成",
  "Recent activity": "近期作业",
  "Recent activity range": "近期作业时间范围",
  "Back to last 24 hours": "回到最近 24 小时",
  "No completed or failed runs in this range.": "所选时间范围内没有已完成或失败的作业。",
  "Syncing…": "正在同步…",
  "Previous or next day": "前一天或后一天",
  "After today, the next day returns to the last 24 hours": "选中今天时，再按右方向键回到最近 24 小时",
  "Reset the hourly chart and failure ranking to the recent range": "将按小时图和作业失败排行恢复为最近 24 小时",
  "Previous day": "前一天",
  "Next day": "后一天",

  // Failure ranking.
  "Most frequent job failures": "作业失败排行",
  "Top {limit}": "前 {limit} 项",
  "Failed / total": "失败 / 总运行",
  "Click a job name for its run history or the failure count for failed runs.": "点击作业名称查看运行历史，点击失败数字查看失败记录。",
  "No failed jobs in this range.": "所选时间范围内没有失败作业。",
  "Could not load job history.": "无法加载作业历史。",
  "Retry": "重试",

  // Virtual clusters page.
  "Other": "其他",
  "Current cluster": "当前使用",
  "Abnormal": "异常",
  "Terminating": "终止中",
  "Terminated": "已终止",
  "Raw state": "原始状态",
  "Copy {value}": "复制 {value}",
  "Search cluster name or ID": "搜索集群名称或 ID",
  "No matching clusters": "没有符合条件的虚拟集群",
  "Switched to {name}": "已切换至 {name}",
  "Previous cluster unavailable. Selected {name}.": "原集群已不可用，已选择 {name}。",
  "Only running cluster: {name}": "当前区域只有一个运行中的虚拟集群 · {name}",
  "No running clusters": "暂无运行中的集群",
  "Cluster unavailable. Retry.": "无法获取虚拟集群，请重试。",
  "Job target differs from the selected cluster.": "作业目标与当前集群不一致，请确认提交目标。",
  "Use {name} as target": "将目标改为 {name}",
  "Clusters": "集群",
  "Cluster operations are read-only by design.": "集群操作按设计为只读。",
  "Loading virtual clusters...": "正在加载虚拟集群...",
  "State": "状态",
  "Namespace": "命名空间",
  "EKS Cluster": "EKS 集群",
  "Created Time": "创建时间",
  "Actions": "操作",
  "View Details": "查看详情",
  "Virtual Cluster Details": "虚拟集群详情",
  "Read-only metadata for the selected EMR Virtual Cluster.": "所选 EMR 虚拟集群的只读元数据。",

  // Empty-state hint. The compact variant is split around the bolded region
  // name, so its leading fragment and its continuation are separate keys.
  "No virtual clusters in {region}": "在 {region} 中未找到虚拟集群",
  "No virtual clusters in": "在",
  ". A wrong account region is the most common cause—open Settings and confirm it matches the region shown in the AWS Console for your EMR virtual cluster.":
    " 中未找到虚拟集群。账户区域配置错误是最常见的原因——请打开设置，确认其与 AWS 控制台中该 EMR 虚拟集群显示的区域一致。",
  "The AWS API call succeeded but returned an empty list. This usually means the region configured for this account does not match where your EMR virtual cluster was created—not missing IAM permissions.":
    "AWS API 调用成功，但返回了空列表。这通常意味着该账户配置的区域与 EMR 虚拟集群的创建区域不一致，而不是缺少 IAM 权限。",
  "Account": "账户",
  "Region": "区域",
  "AWS account": "AWS 账户",
  "the selected region": "所选区域",
  "Open AWS Console → EMR → Virtual clusters and note the region shown there.":
    "打开 AWS 控制台 → EMR → Virtual clusters，记下其中显示的区域。",
  "In Settings, make sure this account uses that same region. Re-import the AWS CLI profile to refresh the region, or delete the account and add it again with the correct region.":
    "在设置中确认该账户使用相同的区域。可重新导入 AWS CLI 配置文件以刷新区域，或删除该账户后使用正确的区域重新添加。",
  "Verify in a terminal:": "在终端中验证：",
  "If the CLI command returns clusters but this app does not, open Help → View Logs. If the API is denied instead of empty, grant":
    "如果 CLI 命令能返回集群而本应用不能，请打开 帮助 → 查看日志。如果 API 是被拒绝而非返回空列表，请授予以下权限："
};

export default dashboard;
