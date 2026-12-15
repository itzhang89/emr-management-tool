import type { TranslationDictionary } from "@/i18n/types";

/**
 * Job History page and the `src/components/emr` job panels: run tables, the job
 * detail popover, the refresh toggle, the virtual-cluster picker, and the two
 * job-run charts. Keys are the exact English source text.
 */
const jobHistory: TranslationDictionary = {
  // Job History page chrome.
  "View run history for {name}": "查看 {name} 的运行历史",
  "Since {date}": "自 {date} 至今",
  "Clear search": "清空搜索",
  "Previous search": "返回上次查询",
  "Back to previous search (Backspace outside text fields)": "返回之前的查询（输入框外按 Backspace 退格键）",
  "Back to previous search": "返回之前的查询",
  "Search job names or IDs": "搜索作业名称或 ID",
  "Exact ID search includes all states and creation times.": "精确 ID 查找已忽略状态和创建时间。",
  All: "全部",
  Succeeded: "成功",
  "Job state": "作业状态",
  "Creation time: {range}": "创建时间：{range}",
  "Last 24 hours": "近 24 小时",
  "Last 7 days": "近 7 天",
  "Last 30 days": "近 1 个月",
  "Start date": "开始日期",
  "End date": "结束日期",
  "Select a start date": "请选择开始日期",
  "Select an end date": "请选择结束日期",
  "1 day selected": "已选择 1 天",
  "{count} days selected": "已选择 {count} 天",
  Today: "今天",
  "No failed jobs in the last 24 hours.": "近 24 小时内没有失败作业。",
  "Expand to 7 days": "扩大到 7 天",
  "Recent job searches": "最近的作业搜索",
  "{count} jobs": "{count} 个作业",

  // Job runs table.
  "Job Name": "作业名称",
  State: "状态",
  "Created Time": "创建时间",
  Duration: "耗时",
  "Estimated from submission time": "从提交时间起估算",
  "Longer than usual · historical average {duration}": "耗时偏长 · 历史平均 {duration}",
  Actions: "操作",
  "Latest {count} jobs submitted from this app for the selected virtual cluster.":
    "本应用为所选虚拟集群最近提交的 {count} 个作业。",

  // Row actions.
  Detail: "详情",
  Analyze: "分析",
  "AI analysis": "AI 分析",
  Kill: "终止",
  Rerun: "重新运行",
  "Kill requested.": "已请求终止。",
  "Found {name}": "找到 {name}",
  "Rerun · {name}": "重新运行 · {name}",

  // Find in AWS empty state.
  "Find in AWS": "在 AWS 中查找",
  "Finding...": "查找中...",

  // Loading and empty states.
  "Loading job history...": "正在加载作业历史...",
  "Loading recent submissions...": "正在加载最近提交...",
  "No jobs match the current filters.": "没有作业符合当前筛选条件。",
  "Syncing job runs from AWS. Auto refresh is enabled.": "正在从 AWS 同步作业运行。自动刷新已启用。",
  "Loading job runs from AWS...": "正在从 AWS 加载作业运行...",
  "Select a virtual cluster to see jobs submitted from this app.": "请选择虚拟集群以查看本应用提交的作业。",
  "Select a virtual cluster to sync job runs from AWS.": "请选择虚拟集群以从 AWS 同步作业运行。",
  "No jobs submitted from this app yet. Auto refresh is enabled.": "本应用尚未提交任何作业。自动刷新已启用。",
  "No jobs submitted from this app for the selected virtual cluster.":
    "本应用尚未为所选虚拟集群提交任何作业。",
  "No job runs found yet. Auto refresh will keep checking AWS.": "尚未找到作业运行。自动刷新会持续检查 AWS。",
  "No job runs found for the selected virtual cluster.": "未找到所选虚拟集群的作业运行。",

  // Pagination.
  "Job history pagination": "作业历史分页",
  "Page {page} of {pageCount}": "第 {page} 页，共 {pageCount} 页",
  "Switch tabs": "切换标签",
  "Control navigation": "控件导航",
  "Exit control navigation": "退出控件导航",
  "Tab switches tabs": "Tab 切换标签页",
  "Tab moves between controls · F6 to exit": "Tab 在控件间移动 · 按 F6 退出",
  "Toggle Tab between switching tabs and moving between controls": "切换 Tab 键的用途，在标签页或控件间移动",
  "Select job": "选择",
  "View details": "查看详情",
  Previous: "上一页",
  Next: "下一页",

  // Job detail popover.
  "Job details": "作业详情",
  "Job run details": "作业运行详情",
  "Resize job details panel": "调整作业详情面板大小",
  "Download JSON": "下载 JSON",
  "Copy Job ID": "复制作业 ID",
  "Loading job details...": "正在加载作业详情...",
  "Job ID copied.": "已复制作业 ID。",
  "Saved to {path}": "已保存至 {path}",
  Started: "开始时间",
  Finished: "结束时间",
  "Release Label": "发行版本",
  "Retry Attempts": "重试次数",
  "Maximum Attempts": "最大尝试次数",
  "State Details": "状态详情",
  "Failure Reason": "失败原因",
  "Execution Role": "执行角色",
  "Created By": "创建者",
  "Client Token": "客户端令牌",
  "Job Driver": "作业驱动",
  Tags: "标签",
  "Configuration Overrides": "配置覆盖",

  // Job details drawer.
  "Previous job": "上一个作业",
  "Next job": "下一个作业",
  "Outside this page": "未在本页",
  "Full screen": "全屏查看",
  "Exit full screen": "退出全屏",
  "View logs": "查看日志",
  "View driver logs": "查看 driver 日志",
  "No driver log was found in the configured sources.": "已配置的日志来源中未找到 driver 日志。",
  "Copy ID": "复制 ID",
  "Copy path": "复制路径",
  "More actions": "更多操作",
  "AWS did not return failure details.": "AWS 未返回失败详情。",
  "Could not copy to the clipboard.": "无法复制到剪贴板。",
  "Copied.": "已复制。",
  "Parameters": "参数",
  "Configuration": "配置",
  "Permissions and identity": "授权与标识",
  "Raw JSON": "原始 JSON",
  "Virtual Cluster ID": "虚拟集群 ID",
  "Copy Job Run ID": "复制 Job Run ID",
  "Copy virtual cluster ID": "复制虚拟集群 ID",
  "Open in S3 Browser": "在 S3 浏览器打开",
  "Entry file": "入口文件",
  "Entry arguments": "入口参数",
  "{count} entry arguments": "{count} 个入口参数",
  "{count} py-files": "{count} 个 py-files",
  "View parameters": "查看参数",
  "Spark submit parameters": "Spark 提交参数",
  "Copy original parameters": "复制原始提交参数",
  "Spark SQL parameters": "Spark SQL 参数",
  "AWS did not return a Spark submit entry file.": "AWS 未返回 Spark 入口文件。",
  "AWS did not return configuration values.": "AWS 未返回配置值。",
  "AWS did not return identity information.": "AWS 未返回授权与标识信息。",
  "Filter configuration": "筛选配置",
  "No matching configuration values.": "没有匹配的配置。",
  "Search JSON": "搜索 JSON",
  "Copy JSON": "复制 JSON",
  "{count} matches": "{count} 项匹配",
  "Copy item {number}": "复制第 {number} 项",
  "Copy {field}": "复制 {field}",
  "Switch jobs": "切换作业",
  "Switch detail tabs": "切换标签",
  "Terminate job?": "确认终止作业？",
  "Terminate {job} in AWS account {account} ({region})?": "终止 AWS 账户 {account}（{region}）中的作业 {job}？",
  "Cancelling": "取消中",
  "Submitted": "已提交",

  // Auto refresh toggle.
  "Auto refresh job history": "自动刷新作业历史",
  "Auto refresh": "自动刷新",

  // Toolbar controls: the words they dropped live here now.
  "Reloads the job list every {seconds} seconds while it is on":
    "开启后每 {seconds} 秒重新加载作业列表",
  "Only job runs from this virtual cluster are listed": "只列出该虚拟集群下的作业运行",

  // The workspace's tab strip: Job History is the fixed first tab, every job
  // whose logs are open gets one of its own, and `+` starts an empty one.
  "New log tab": "新建日志标签页",
  "Open a log tab": "新建日志标签页",
  "Close a log tab first — {used} of {max} are open.":
    "请先关闭一个日志标签页——当前已打开 {used}/{max} 个。",

  // Virtual cluster picker.
  "Loading virtual clusters...": "正在加载虚拟集群...",
  "Select virtual cluster": "选择虚拟集群",

  // Shared job status labels.
  Success: "成功",
  Failed: "失败"
};

export default jobHistory;
