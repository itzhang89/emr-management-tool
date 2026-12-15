import type { TranslationDictionary } from "@/i18n/types";

/**
 * DBHub: the connection hub (Overview, connection wizard, network profiles)
 * and both query workspaces (Glue/Athena and per-connection JDBC).
 *
 * Keys are the exact English source text. Error and failure copy is
 * deliberately absent — `toast.error`, inline errors and every service-layer
 * message stay in English by product decision, so a missing key here is the
 * correct outcome for them.
 */
const dbhub: TranslationDictionary = {
  "Allow changes in manual queries": "允许手动查询修改数据",
  "AI access follows the selected policy": "AI 按下方策略访问此连接",
  "Writable": "可写",
  "Manage {name}": "管理 {name}",
  "Open query": "打开查询",
  "Search connections": "搜索连接",
  "Search by name or address": "搜索连接名称或地址",
  "Database type": "数据库类型",
  "All types": "全部类型",
  "Connection": "连接名称",
  "Network": "网络 / 用户",
  "Access": "权限",
  "Actions": "操作",
  "No matching connections": "没有匹配的连接",
  "Resize catalog": "调整目录宽度",
  "{count} items": "共 {count} 项",
  "Data catalog": "数据目录",
  "Clear filter": "清空筛选",
  "Copied": "已复制",
  "Copy failed": "复制失败",
  "Generate SELECT in new tab": "在新标签生成 SELECT",
  "Copy name": "复制名称",
  "Copy qualified name": "复制完整名称",
  "Expand results": "展开查询结果",
  "Collapse results": "收起查询结果",
  "Maximize results": "最大化查询结果",
  "Restore results": "还原查询结果",
  "Run": "运行",
  "Filter fields": "筛选字段或属性",
  "Copy path": "复制路径",
  "Open in S3 Browser": "在 S3 浏览器打开",
  // --- DbHubPage: the fixed second-level tabs ------------------------------
  Overview: "概览",
  "Glue Catalog": "Glue 数据目录",

  // --- OverviewPanel -------------------------------------------------------
  "Database connections": "数据库连接",
  "No connections for this AWS account yet.": "此 AWS 账户暂无连接。",
  "{count} connection(s), pinned to tabs: {pinned}": "共 {count} 个连接，已固定到标签页：{pinned}",
  "Manage Network Profiles": "管理网络配置",
  "Network Profiles ({count}) — SSH tunnels & SOCKS5 proxies":
    "网络配置（{count}）——SSH 隧道与 SOCKS5 代理",
  "Add Connection": "添加连接",
  "Loading connections…": "正在加载连接…",
  "Delete connection?": "删除连接？",
  'Delete "{name}"?': "删除“{name}”？",
  "This removes the saved connection and its passwords, hides its query tab, and drops its cached workspace. Read-only AI queries to it are disabled too. This cannot be undone.":
    "这将移除已保存的连接及其密码、隐藏其查询标签页，并清除其缓存的工作区。发往该连接的只读 AI 查询也将被禁用。此操作无法撤销。",

  // --- ConnectionCard ------------------------------------------------------
  "pinned to tabs": "已固定到标签页",
  "removed from tabs": "已从标签页移除",
  "writes allowed": "已允许写入",
  "writes disabled": "已禁用写入",
  "enabled for AI": "已为 AI 启用",
  "disabled for AI": "已为 AI 禁用",
  "{name}: {items}.": "{name}：{items}。",
  "AI read-only": "AI 只读",
  // The badge reads as an absolute promise, and this app can only partly keep
  // it — so the hover text says how it is kept, and what to do instead.
  "Read-only by rule, not by guarantee: each statement is classified as a read or refused, and the session opens in read-only mode. The check judges a statement's shape, so a statement that slips through still runs — grant the database account read-only permissions for protection that holds.":
    "“只读”是按规则判断，而非绝对保证：每条语句会被归类为读操作或被拒绝，会话也以只读模式打开。但判断依据是语句的形态，因此仍可能有语句绕过——真正可靠的做法是给数据库账号本身只授予只读权限。",
  "No read-only SQL tool is registered for the AI on this connection: only you can run queries on it.":
    "此连接未向 AI 注册只读 SQL 工具：只有你可以对它执行查询。",
  Manual: "手动",
  "Delete {name}": "删除 {name}",
  "Delete connection": "删除连接",
  "Test {name}": "测试 {name}",
  "Edit {name}": "编辑 {name}",
  "Edit connection": "编辑连接",
  "Network:": "网络：",
  "Direct connection": "直连",
  "Auth:": "认证：",
  "Show as tab": "显示为标签页",
  "Allow writes": "允许写入",
  "Your own queries may modify this database — the AI still cannot":
    "你自己的查询可以修改此数据库——AI 仍然不能",
  "Enabled for AI": "为 AI 启用",
  "Read-only SQL tool": "只读 SQL 工具",

  // --- ConnectionFormDialog ------------------------------------------------
  "Connect to a database": "连接到数据库",
  "Settings apply to the active AWS account. Passwords are stored in the system credential store, never in the app database.":
    "设置应用于当前 AWS 账户。密码存储在系统凭据库中，绝不写入应用数据库。",
  Driver: "驱动",
  "My MySQL Prod": "我的 MySQL 生产库",
  Server: "服务器",
  // Still used by the network-profile editor's host field.
  Host: "主机",
  "Server Host": "服务器主机",
  Port: "端口",
  Database: "数据库",
  // The one dial field that may be left empty.
  "(optional)": "（可选）",
  Authentication: "认证",
  Username: "用户名",
  Password: "密码",
  // The group that decides where the five dial fields come from — a manual
  // password, or a Secrets Manager secret that overrides them all.
  "Authentication source": "认证来源",
  "Auth mode": "认证方式",
  "Manual password": "手动密码",
  Secret: "密钥",
  // Product name: it stays as AWS spells it.
  "AWS Secrets Manager": "AWS Secrets Manager",
  "Select a secret…": "选择密钥…",
  "No secrets in this account yet — create one on the Secrets page, then bind it here.":
    "此账户暂无密钥——请先在“密钥管理”页面创建，然后回到这里绑定。",
  // A locked field asks for nothing: the secret already carries it. The two
  // lines below cover the states the locked fields cannot show on their own.
  "Not in the secret — enter it here": "密钥未提供——请在此填写",
  "Reading secret…": "正在读取密钥…",
  "Could not read this secret's fields — fill the values below. The secret still supplies them at connect time.":
    "无法读取此密钥的字段——请在下方填写。连接时仍以密钥中的值为准。",
  "Local password": "本地密码",
  SM: "SM",
  "•••••••• (saved — leave blank to keep)": "••••••••（已保存——留空则保持不变）",
  "Routing & AI": "路由与 AI",
  "Network Profile": "网络配置",
  "(None — direct connection)": "（无——直连）",
  "Show as tab (next to Glue Catalog)": "显示为标签页（位于 Glue 数据目录旁）",
  "Enable read-only SQL tool for AI": "为 AI 启用只读 SQL 工具",
  "Test Connection": "测试连接",
  Save: "保存",
  "Save and Close": "保存并关闭",
  Cancel: "取消",

  // --- NetworkProfilesSection ----------------------------------------------
  "Network profiles": "网络配置",
  "Network Profiles": "网络配置",
  "SSH tunnels and SOCKS5 proxies for the active AWS account. Double-click a name to rename it.":
    "当前 AWS 账户的 SSH 隧道与 SOCKS5 代理。双击名称即可重命名。",
  "SSH tunnels and SOCKS5 proxies this account's connections can dial through.":
    "该账户的连接可以经由这些 SSH 隧道与 SOCKS5 代理拨出。",
  "Create a profile to route database connections through SSH tunnels or SOCKS5 proxies.":
    "创建配置，让数据库连接经由 SSH 隧道或 SOCKS5 代理。",
  "Profile is in use": "配置正在使用中",
  '"{name}" is still bound to {count} {connections}.': "“{name}” 仍绑定到 {count} 个{connections}。",
  connection: "连接",
  connections: "连接",
  "Remove the Network Profile from those connections before deleting it, or they will keep pointing at a tunnel that no longer exists.":
    "请先解除这些连接的网络配置，否则它们会继续指向已不存在的隧道。",
  Close: "关闭",
  "Delete profile?": "删除配置？",
  "Connections already route directly; this only removes the profile so it can no longer be chosen.":
    "这些连接已经直连；此操作只是删除该配置，使其不再可选。",
  "Delete profile": "删除配置",
  "Loading…": "加载中…",
  "Profile name": "配置名称",
  "No profiles yet.": "暂无配置。",
  "Create profile": "创建配置",
  Create: "创建",
  Delete: "删除",
  "Copy profile": "复制配置",
  Copy: "复制",
  'Profile "{name}" created.': "已创建配置“{name}”。",
  'Profile copied as "{name}".': "已复制为配置“{name}”。",
  "Profile renamed.": "配置已重命名。",
  "Profile applied.": "配置已应用。",
  'Connection "{name}" deleted.': "已删除连接“{name}”。",
  'Profile "{name}" deleted.': "已删除配置“{name}”。",
  "New profile": "新配置",
  "{name} copy": "{name} 副本",

  // --- ProfileDetail -------------------------------------------------------
  // The SSH auth picker swaps labels: what the secret field means (a password
  // or a key passphrase) and what `host` means (an address or a config alias).
  "Double-click the name in the list to rename.": "双击列表中的名称可重命名。",
  "SSH Tunnel": "SSH 隧道",
  Proxy: "代理",
  Enabled: "启用",
  "Forwards database traffic through an SSH server. The database host/port you enter here is the *target* the tunnel opens on the far side.":
    "通过 SSH 服务器转发数据库流量。此处填写的数据库主机/端口是隧道在远端打开的*目标*。",
  "Alias mode reads": "别名模式读取",
  ": HostName, User, Port, IdentityFile and your existing jump chains come from there — the fields below are ignored except the alias itself. The passphrase field is only used when the config's key file is encrypted.":
    "：HostName、User、Port、IdentityFile 以及现有的跳板链都来自该文件——除别名本身外，下面的字段都会被忽略。仅当配置中的密钥文件已加密时才会用到密码短语字段。",
  "Host/IP": "主机/IP",
  "Key passphrase": "密钥密码短语",
  "Key passphrase (if encrypted)": "密钥密码短语（若已加密）",
  "SSH config alias": "SSH 配置别名",
  "User Name": "用户名",
  "Key file": "密钥文件",
  "Save credentials": "保存凭据",
  "(saved)": "（已保存）",
  "Dials database hosts through a SOCKS5 proxy.": "通过 SOCKS5 代理连接数据库主机。",
  "User name": "用户名",
  "Save password": "保存密码",
  "Save password/passphrase": "保存密码/密码短语",
  "Test tunnel configuration": "测试隧道配置",
  "Test proxy configuration": "测试代理配置",
  "Handshake-only; no SQL runs.": "仅握手；不执行 SQL。",
  Apply: "应用",
  active: "使用中",

  // --- DbAnalyzeDialog -----------------------------------------------------
  "Analyze with AI": "用 AI 分析",
  "Opens a new Chat session for": "为以下对象打开新的对话会话：",
  ". Describe what you want the assistant to do.": "。描述你希望助手做什么。",
  Instruction: "指令",
  "e.g. Count rows by status in the last 7 days and flag anomalies":
    "例如：按状态统计最近 7 天的行数并标记异常",
  "⌘/Ctrl+Enter to send": "⌘/Ctrl+Enter 发送",
  "Open Chat": "打开对话",

  // --- ConnectionQueryTab --------------------------------------------------
  "Analyze with AI · opens Chat with this connection's context":
    "用 AI 分析 · 打开带有此连接上下文的对话",
  "Expand catalog panel": "展开目录面板",
  "Show catalog": "显示目录",
  "Read-only": "只读",
  "Writes allowed": "允许写入",
  "Writes allowed — statements that change data run here.":
    "允许写入 — 会改动数据的语句将在此执行",
  "Read-only — the gate refuses every statement that is not a read.":
    "只读 — 只读闸门会拦截所有非读取语句",
  manual: "手动",
  "Stop query": "停止查询",
  "stops reading; the server notices when the connection closes":
    "停止读取；连接关闭后服务端会察觉",
  "Run in new tab": "在新标签页中运行",
  "the result opens as its own tab beside this one": "结果会在本标签页旁以独立标签页打开",
  "Run query": "运行查询",
  "the read-only gate blocks every non-SELECT statement": "只读闸门会拦截所有非 SELECT 语句",
  "Write {kind} SQL here…": "在此编写 {kind} SQL…",
  "Back one level": "返回上一级",
  "Filter tables": "筛选表",
  "Filter databases": "筛选数据库",
  "No databases.": "无数据库。",
  "No schemas.": "无模式。",
  "No tables.": "无表。",
  "Choose what to show": "选择要显示的内容",
  "Showing {selected} of {total} object kinds": "显示 {total} 种对象类型中的 {selected} 种",
  "Run a query to see results here.": "运行查询后在此查看结果。",
  Cancelled: "已取消",
  "{count} row": "{count} 行",
  "{count} rows": "{count} 行",
  truncated: "已截断",
  "from row {row}": "从第 {row} 行开始",
  "Export CSV": "导出 CSV",
  "the rows loaded here, not the whole result": "此处已加载的行，而非整个结果集",
  "Query returned no rows.": "查询未返回任何行。",
  "Load more rows": "加载更多行",
  "Each page re-runs the query. Add an ORDER BY so pages stay stable.":
    "每页都会重新执行查询。请添加 ORDER BY 以保持分页稳定。",
  "The result set exceeded the local cache budget, so only this tab's metadata was kept.":
    "结果集超出本地缓存配额，因此仅保留了此标签页的元数据。",
  "Rerun to load fresh results": "重新运行以加载最新结果",
  // Athena's half of the pane: a page that failed to arrive, and the export
  // hint that says the opposite of DBHub's about what the file will hold.
  "Failed to load query results.": "加载查询结果失败。",
  "the whole result, as Athena wrote it to S3": "整个结果集，与 Athena 写入 S3 的内容一致",

  // --- ResultPane / ResultViewRail -----------------------------------------
  // The rail's two format labels reach `t()` through a variable, so they are
  // absent from the literal-key scanner and are listed here for the runtime
  // lookup. ("Text" already lives in the AI shard; this rail and that shard
  // agree on it word for word.)
  Grid: "网格",
  Record: "单条记录",
  "Stopped before it returned any rows.": "在返回任何行之前已停止。",
  "The run failed, so there are no rows to show.": "运行失败，因此没有可显示的行。",

  // --- ResultRecordPanel ---------------------------------------------------
  "Record {position} of {total}": "第 {position} 条记录，共 {total} 条",
  "Previous record": "上一条记录",
  "Next record": "下一条记录",
  "Copy this record": "复制这条记录",

  // --- ResultGrid ----------------------------------------------------------
  "Sort by {column}": "按 {column} 排序",
  "Column actions for {column}": "{column} 的列操作",
  "Sort ascending": "升序排列",
  "Sort descending": "降序排列",
  "Clear sort": "清除排序",
  "Filter": "筛选",
  "No rows on this page match the filter.": "本页没有符合筛选条件的行。",

  // --- ResultFilterBar -----------------------------------------------------
  "Filter results": "筛选结果",
  "Enter a SQL expression to filter results": "输入 SQL 表达式筛选结果",
  "Conditions are joined with AND. Ctrl+Space lists the columns.":
    "多个条件用 AND 连接；按 Ctrl+Space 显示可选的列名。",

  // --- ResultFilterChips ---------------------------------------------------
  // ("Clear all" already lives in the AI shard, which these chips borrow word
  // for word — the button means the same thing in both places.)
  "{kept} of {total} rows match": "{total} 行中有 {kept} 行符合条件",
  "Remove filter": "移除筛选条件",

  // --- ResultTextView ------------------------------------------------------
  "Tab-separated · {count} rows on this page": "制表符分隔 · 本页 {count} 行",
  "Tab-separated · {count} of {total} rows on this page":
    "制表符分隔 · 本页 {total} 行中的 {count} 行",
  "Copy as text": "复制为文本",

  // --- ResultBottomBar -----------------------------------------------------
  "First page": "第一页",
  "Next page · re-runs the query": "下一页 · 会重新执行查询",
  "Last page · needs a row count first": "最后一页 · 需先统计总行数",
  Export: "导出",
  // Format names, not prose — they are spelled the same in every locale.
  CSV: "CSV",
  JSON: "JSON",
  "one object per row, as the driver sent it": "每行一个对象，与驱动返回的一致",
  "Rows per page": "每页行数",
  "Rows per page · takes effect on the next run, up to {max}":
    "每页行数 · 下次运行时生效，最大 {max}",
  Count: "统计",
  "Total rows · runs COUNT(*) over the whole statement": "总行数 · 对整个语句执行 COUNT(*)",
  "Count all rows · re-runs the query inside COUNT(*), which can be slow":
    "统计总行数 · 在 COUNT(*) 中重新执行查询，可能较慢",
  "rows {from}–{to}": "第 {from}–{to} 行",
  "updated {at}": "更新于 {at}",

  // --- QueryTabsPanel ------------------------------------------------------
  "New query tab": "新建查询标签页",
  "Close a query tab first — {used} of {max} are open.":
    "请先关闭一个查询标签页——当前已打开 {used}/{max} 个。",
  "Resize the editor and result areas": "调整编辑器与结果区域的高度",

  // --- SqlEditor / AthenaSqlEditor -----------------------------------------
  "Write SQL here…": "在此编写 SQL…",
  "SQL editor": "SQL 编辑器",
  "Write Athena SQL here…": "在此编写 Athena SQL…",
  "No statement to run.": "没有可执行的语句。",
  "SQL could not be fully parsed; running the original text.":
    "SQL 未能完整解析，将按原文执行。",
  "No result tabs.": "无结果标签页。",
  "Close {title}": "关闭 {title}",

  // --- GlueCatalogTab ------------------------------------------------------
  "Athena query started.": "Athena 查询已启动。",
  "Athena query cancelled.": "Athena 查询已取消。",
  "Exported CSV to {path}": "已导出 CSV 至 {path}",
  "Table metadata updated.": "表元数据已更新。",
  "Database metadata updated.": "数据库元数据已更新。",
  "Drop table query started.": "删除表查询已启动。",
  "SQL saved to favorites.": "SQL 已保存到收藏。",
  Query: "查询",
  "Database Metadata": "数据库元数据",
  "Table Metadata": "表元数据",
  "Table metadata": "表元数据",
  "Query settings": "查询设置",
  "S3 path required": "需要 S3 路径",
  "Drop table?": "删除表？",
  "This runs `DROP TABLE IF EXISTS {database}.{table}` in Athena and cannot be undone.":
    "这会在 Athena 中执行 `DROP TABLE IF EXISTS {database}.{table}`，且无法撤销。",
  "Drop table": "删除表",
  "Missing LOCATION clause": "缺少 LOCATION 子句",
  "This CREATE DATABASE statement does not include LOCATION. Athena allows it, but databases without an S3 location can be harder to manage later.":
    "此 CREATE DATABASE 语句未包含 LOCATION。Athena 允许这样做，但之后管理没有 S3 位置的数据库会更麻烦。",
  "This CREATE TABLE statement does not include LOCATION. Athena allows it for some cases, but external tables usually need an S3 path.":
    "此 CREATE TABLE 语句未包含 LOCATION。Athena 在某些情况下允许这样做，但外部表通常需要一个 S3 路径。",
  "Continue anyway?": "仍要继续吗？",
  "Don't remind me again for this account": "此账户不再提醒",
  Continue: "继续",

  // --- CatalogTree ---------------------------------------------------------
  "Back to databases": "返回数据库列表",
  "Loading databases...": "正在加载数据库...",
  "No databases found.": "未找到数据库。",
  "Show details for {name}": "显示 {name} 的详情",
  "Database details": "数据库详情",
  "Loading tables...": "正在加载表...",
  "No tables in this database.": "此数据库中没有表。",
  "Table details": "表详情",

  // --- DatabaseMetadataPanel -----------------------------------------------
  "Loading database metadata...": "正在加载数据库元数据...",
  "Read-only by default. Enable edit mode to update Glue database metadata.":
    "默认只读。启用编辑模式以更新 Glue 数据库元数据。",
  "Hover a database in the catalog and click the info icon to view metadata.":
    "在目录中悬停数据库并点击信息图标即可查看元数据。",
  "CREATE DATABASE DDL copied.": "已复制 CREATE DATABASE DDL。",
  "Copy DDL": "复制 DDL",
  "Edit metadata": "编辑元数据",
  " (read-only)": "（只读）",
  Created: "创建时间",
  Key: "键",
  Value: "值",
  "No properties.": "无属性。",
  "Remove property {key}": "移除属性 {key}",
  "New key": "新键",
  "New value": "新值",
  Add: "添加",

  // --- TableMetadataPanel --------------------------------------------------
  "Loading table metadata...": "正在加载表元数据...",
  "Select a table to view metadata.": "选择一张表以查看元数据。",
  "Read-only by default. Enable edit mode to update Glue metadata.":
    "默认只读。启用编辑模式以更新 Glue 元数据。",
  "Read-only by default. Enable edit mode to update comments.":
    "默认只读。启用编辑模式以更新注释。",
  "Read-only. Turn on Allow writes on the connection to edit comments.":
    "只读。请在连接上打开「允许写入」后再编辑注释。",
  "CREATE TABLE DDL copied.": "已复制 CREATE TABLE DDL。",
  "Failed to copy DDL.": "复制 DDL 失败。",
  "Failed to load table metadata.": "加载表元数据失败。",
  "Failed to update table metadata.": "更新表元数据失败。",
  "Show table metadata for {name}": "查看 {name} 的表元数据",
  Description: "描述",
  "Double-click to edit": "双击编辑",
  "Double-click to edit description": "双击编辑描述",
  Owner: "所有者",
  "Table type": "表类型",
  Engine: "引擎",
  Collation: "排序规则",
  "Estimated rows": "估计行数",
  "Data size": "数据大小",
  Updated: "更新时间",
  Location: "位置",
  Columns: "列",
  Indexes: "索引",
  Properties: "属性",
  DDL: "DDL",
  "#": "#",
  Null: "可空",
  Default: "默认值",
  Extra: "额外",
  Unique: "唯一",
  Yes: "是",
  No: "否",
  "Add column": "添加列",
  "Partition keys": "分区键",
  "Add partition key": "添加分区键",
  "Storage formats": "存储格式",
  Parameters: "参数",
  Type: "类型",
  Name: "名称",
  Comment: "注释",
  "No columns.": "无列。",
  "No indexes.": "无索引。",
  "Remove {kind} {name}": "移除 {kind} {name}",
  "No parameters.": "无参数。",
  "Remove parameter {key}": "移除参数 {key}",
  "Add parameter": "添加参数",
  "(system)": "（系统）",
  column: "列",
  "partition key": "分区键",

  // --- Athena result area --------------------------------------------------
  // Scanned is the one fact only Athena has; the rest of what the old panel
  // said above the table is now the shared pane's, and says itself there.
  "Scanned:": "已扫描：",
  "Loading results...": "正在加载结果...",

  // --- SqlQueryMenus -------------------------------------------------------
  // Only the JDBC templates' labels are prose and translate; the Glue list
  // names SQL statements (`CREATE DATABASE`, `MSCK REPAIR TABLE`), which stay.
  "Saved query": "已保存的查询",
  "Save to favorites": "保存到收藏",
  "Choose a name for this saved SQL query.": "为此已保存的 SQL 查询选择一个名称。",
  "Favorite name": "收藏名称",
  "SQL templates": "SQL 模板",
  "Query history": "查询历史",
  "No recent queries yet.": "暂无最近的查询。",
  "Already in favorites": "已在收藏中",
  "Add to favorites": "添加到收藏",
  "Saved favorites": "已保存的收藏",
  "No favorite queries yet.": "暂无收藏的查询。",
  "Remove {name}": "移除 {name}",
  "Remove favorite": "移除收藏",
  "Sample rows": "示例行",
  "Count rows": "统计行数",
  "Group and count": "分组统计",
  "Join two tables": "连接两张表",
  "Recent rows": "最近的行",
  "Explain a plan": "查看执行计划",
  // Glue's template names are prose too; the ones that name a statement
  // (`CREATE DATABASE`, `MSCK REPAIR TABLE`) stay English and are simply
  // absent from this dictionary.
  "SELECT sample": "SELECT 示例",
  "CREATE ORC table": "创建 ORC 表",
  "CREATE Parquet table": "创建 Parquet 表",

  // --- AthenaQuerySettingsDialog -------------------------------------------
  "Set up Athena query output": "设置 Athena 查询输出",
  "Fix query output settings": "修复查询输出设置",
  "Choose a workgroup and an S3 folder for Athena query results before running SQL.":
    "在运行 SQL 之前，为 Athena 查询结果选择一个工作组和 S3 文件夹。",
  "Athena could not write query results with the current settings. Update the S3 output path or workgroup.":
    "Athena 无法使用当前设置写入查询结果。请更新 S3 输出路径或工作组。",
  "Configure the Athena workgroup and S3 path used when running queries.":
    "配置运行查询时使用的 Athena 工作组与 S3 路径。",
  "Query results are written to S3. Pick a bucket prefix your AWS account can write to, for example":
    "查询结果会写入 S3。请选择一个你的 AWS 账户可写入的桶前缀，例如",
  ".": "。",
  Workgroup: "工作组",
  "Managed results": "托管结果",
  "S3 results": "S3 结果",
  Managed: "托管",
  "This workgroup uses Athena managed query results. An S3 path is optional.":
    "此工作组使用 Athena 托管查询结果。S3 路径为可选项。",
  "S3 query results path": "S3 查询结果路径",
  "Not configured": "未配置",
  "Loading saved settings...": "正在加载已保存的设置...",
  "Browse S3 results path": "浏览 S3 结果路径",
  Done: "完成",

  // --- schemaObjects (service) ---------------------------------------------
  // UI labels for the object-kind filter, not SQL identifiers.
  Tables: "表",
  Views: "视图",
  Procedures: "存储过程",
  Functions: "函数",
  Events: "事件",
  "Foreign Tables": "外部表",
  "Materialized Views": "物化视图",

  // --- ConnectionCard: the AI's mode ----------------------------------------
  "AI may": "AI 可以",
  "Observer": "观察者",
  "Reads only.": "只读取。",
  "Reads freely; changes wait for your Confirm in chat.":
    "读操作自由执行；改动会在对话中等待你点确认。",
  "Reads and allowed changes run without asking.": "读操作与允许的改动直接执行，不再询问。",
  "AI set to {mode}": "AI 已设为 {mode}",

  // --- ConfirmRunDialog -----------------------------------------------------
  "Run this statement?": "要执行这条语句吗？",
  "Nothing has run yet.": "尚未执行任何语句。",
  "Run it": "执行",

  // --- Gate rules editor ---------------------------------------------------
  "Command rules — {scope}": "命令规则 — {scope}",
  "Commands you do not list run at the tier shown. A rule key is a verb, a routine name, or a glob like etl_*.": "未列出的命令按所示档位执行。规则的键可以是动词、过程名，或像 etl_* 这样的通配符。",
  "A rule of * on its own is not a rule. Give it a prefix, like etl_*.": "单独一个 * 不算规则。给它一个前缀，例如 etl_*。",
  Free: "自由执行",
  Refuse: "拒绝",
  "runs without asking": "直接执行",
  "a person is asked first": "先询问你",
  "never runs": "永不执行",
  "Tier for {key}": "{key} 的档位",
  "Remove the rule for {key}": "删除 {key} 的规则",
  "TRUNCATE, sp_rebuild, etl_*…": "TRUNCATE、sp_rebuild、etl_*…",
  "Rule key": "规则键",
  Tier: "档位",
  "Add rule": "添加规则",
  "Recently refused": "最近被拒绝",
  "What the gate turned away here — the quickest way to write the rule it needs.": "此处被门禁拦下的语句——这是写出它所需规则的最快途径。",
  "Make a rule": "建规则",
  "Ignore {sql}": "忽略 {sql}",
  "Gate rules": "门禁规则",
  "Gate rules ({count}) — what every database may run": "门禁规则（{count}）—— 所有数据库可以执行什么",
  "All databases": "所有数据库",
  "Account rules saved.": "账户规则已保存。",
  "Command rules": "命令规则",
  "Command rules · what this database allows, confirms and refuses": "命令规则 · 这个数据库允许、需确认、拒绝哪些命令",
  "Rules saved for {name}.": "已保存 {name} 的规则。",
};

export default dbhub;
