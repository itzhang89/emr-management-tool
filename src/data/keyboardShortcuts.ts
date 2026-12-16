import { formatModShortcut, formatShortcutsHelpLabel, navigationDigits, settingsShortcutKey } from "@/lib/keyboardShortcut";
import { getPageMeta, navigationItems, type PageId } from "@/pages/pageMeta";

export const SHORTCUT_IDS = {
  OPEN_SHORTCUTS_HELP: "open-shortcuts-help",
  SIDEBAR_TOGGLE: "sidebar-toggle",
  ACCOUNT_SWITCH: "account-switch",
  NAV_PREV_PAGE: "nav-prev-page",
  NAV_NEXT_PAGE: "nav-next-page",
  GLUE_CATALOG_TOGGLE: "glue-catalog-toggle",
  GLUE_RUN_QUERY: "glue-run-query",
  GLUE_RUN_NEW_TAB: "glue-run-new-tab",
  GLUE_CYCLE_RESULT_TAB_PREV: "glue-cycle-result-tab-prev",
  GLUE_CYCLE_RESULT_TAB_NEXT: "glue-cycle-result-tab-next",
  DB_QUERY_TAB_NEW: "db-query-tab-new",
  DB_QUERY_TAB_PREVIOUS: "db-query-tab-previous",
  DB_QUERY_TAB_NEXT: "db-query-tab-next",
  DB_QUERY_TAB_CLOSE: "db-query-tab-close",
  LOGS_TREE_TOGGLE: "logs-tree-toggle",
  LOGS_FIND: "logs-find",
  LOGS_FOCUS_JOB_ID: "logs-focus-job-id",
  CHAT_CLEAR_CONTEXT: "chat-clear-context",
  DASHBOARD_DAYS: "dashboard-days",
  DASHBOARD_RECENT: "dashboard-recent",
  HISTORY_CONTROLS: "history-controls",
  HISTORY_FOCUS_SEARCH: "history-focus-search",
  TAB_NEW: "tab-new",
  TAB_PREVIOUS: "tab-previous",
  TAB_NEXT: "tab-next",
  TAB_CLOSE: "tab-close",
  S3_EDIT_PATH: "s3-edit-path",
  S3_RENAME: "s3-rename",
  S3_FILTER: "s3-filter",
  S3_SAVE: "s3-save",
  S3_LIST_MOVE: "s3-list-move",
  S3_LIST_ENTER: "s3-list-enter",
  S3_FOCUS_EDITOR: "s3-focus-editor",
  S3_FOCUS_LIST: "s3-focus-list",
  S3_GO_UP: "s3-go-up",
  S3_FIND: "s3-find",
  S3_FIND_NEXT: "s3-find-next",
  S3_FIND_PREVIOUS: "s3-find-previous",
  S3_REPLACE: "s3-replace",
  SUBMIT_JOB: "submit-job",
  SUBMIT_PREVIEW_JSON: "submit-preview-json",
  SUBMIT_TOGGLE_MODE: "submit-toggle-mode"
} as const;

export type NavigationShortcutId = `nav-${PageId}`;

export type ShortcutId = (typeof SHORTCUT_IDS)[keyof typeof SHORTCUT_IDS] | NavigationShortcutId;

export type ShortcutCategoryId =
  | "global"
  | "navigation"
  | "account"
  | "glue"
  | "dashboard"
  | "history"
  | "logs"
  | "s3"
  | "submit"
  | "ai";

export interface ShortcutCategory {
  id: ShortcutCategoryId;
  label: string;
  description?: string;
}

export interface KeyboardShortcutEntry {
  id: ShortcutId;
  category: ShortcutCategoryId;
  label: string;
  description: string;
  keys: string[];
}

export const shortcutCategories: ShortcutCategory[] = [
  { id: "global", label: "Global", description: "Available from any page" },
  { id: "navigation", label: "Navigation", description: "Jump between primary pages" },
  { id: "account", label: "Account", description: "AWS account switching" },
  { id: "glue", label: "DBHub", description: "Databases, connections and queries" },
  { id: "dashboard", label: "Dashboard", description: "Recent activity" },
  { id: "history", label: "Job History", description: "Search and refresh job runs" },
  { id: "logs", label: "Job Logs", description: "Job log tree and viewer" },
  { id: "s3", label: "S3 Browser", description: "When the object list or editor has focus" },
  { id: "submit", label: "Submit Job", description: "Template-driven job submission" },
  { id: "ai", label: "AI Assistant", description: "Chat and model settings" }
];

const navigationShortcuts: KeyboardShortcutEntry[] = navigationItems.slice(0, navigationDigits.length).map((item, index) => ({
  id: `nav-${item.id}`,
  category: "navigation",
  label: `Go to ${item.label}`,
  description: item.description,
  keys: [formatModShortcut(navigationDigits[index]!)]
}));

navigationShortcuts.push({
  id: "nav-settings",
  category: "navigation",
  label: "Go to Settings",
  description: getPageMeta("settings").description,
  keys: [formatModShortcut(settingsShortcutKey)]
});

export function getNavigationShortcut(pageId: PageId) {
  return navigationShortcuts.find((entry) => entry.id === `nav-${pageId}`)?.keys[0];
}

export const keyboardShortcuts: KeyboardShortcutEntry[] = [
  {
    id: SHORTCUT_IDS.OPEN_SHORTCUTS_HELP,
    category: "global",
    label: "Open shortcuts",
    description: "Show keyboard shortcuts for the app (Help menu)",
    keys: [formatShortcutsHelpLabel()]
  },
  {
    id: SHORTCUT_IDS.SIDEBAR_TOGGLE,
    category: "global",
    label: "Toggle navigation",
    description: "Collapse or expand the primary navigation sidebar",
    keys: [formatModShortcut("/")]
  },
  {
    id: SHORTCUT_IDS.ACCOUNT_SWITCH,
    category: "account",
    label: "Switch AWS account",
    description: "Open the account switcher. Use ↑ or ↓ to select, or press the shortcut again to cycle. Press Enter to activate.",
    keys: [formatModShortcut("E")]
  },
  ...navigationShortcuts,
  {
    id: SHORTCUT_IDS.NAV_PREV_PAGE,
    category: "navigation",
    label: "Previous page",
    description: "Go to the previous page in the sidebar order",
    keys: [formatModShortcut("[")]
  },
  {
    id: SHORTCUT_IDS.NAV_NEXT_PAGE,
    category: "navigation",
    label: "Next page",
    description: "Go to the next page in the sidebar order",
    keys: [formatModShortcut("]")]
  },
  {
    id: SHORTCUT_IDS.GLUE_CATALOG_TOGGLE,
    category: "glue",
    label: "Toggle catalog panel",
    description: "Show or hide the catalog sidebar of the workspace you are in",
    keys: [formatModShortcut("\\")]
  },
  {
    id: SHORTCUT_IDS.DASHBOARD_DAYS,
    category: "dashboard",
    label: "Previous or next day",
    description: "After today, the next day returns to the last 24 hours",
    keys: ["←", "→"]
  },
  {
    id: SHORTCUT_IDS.DASHBOARD_RECENT,
    category: "dashboard",
    label: "Back to last 24 hours",
    description: "Reset the hourly chart and failure ranking to the recent range",
    keys: ["Backspace"]
  },
  {
    id: SHORTCUT_IDS.HISTORY_CONTROLS,
    category: "history",
    label: "Control navigation",
    description: "Toggle Tab between switching tabs and moving between controls",
    keys: ["F6"]
  },
  {
    id: SHORTCUT_IDS.HISTORY_FOCUS_SEARCH,
    category: "history",
    label: "Focus job search",
    description: "Focus the Job History search box",
    keys: [formatModShortcut("F")]
  },
  {
    id: SHORTCUT_IDS.TAB_NEW,
    category: "history",
    label: "New log tab",
    description: "Open an empty log tab and type a job id into it",
    keys: [formatModShortcut("N")]
  },
  {
    id: SHORTCUT_IDS.TAB_PREVIOUS,
    category: "history",
    label: "Previous tab",
    description: "Move to the tab on the left in the Job History workspace",
    keys: [formatModShortcut("[", { shift: true }), "Shift+Tab"]
  },
  {
    id: SHORTCUT_IDS.TAB_NEXT,
    category: "history",
    label: "Next tab",
    description: "Move to the tab on the right in the Job History workspace",
    keys: [formatModShortcut("]", { shift: true }), "Tab"]
  },
  {
    id: SHORTCUT_IDS.TAB_CLOSE,
    category: "history",
    label: "Close tab",
    description: "Close the log tab in front — the job list tab always stays",
    keys: [formatModShortcut("W")]
  },
  {
    id: SHORTCUT_IDS.LOGS_TREE_TOGGLE,
    category: "logs",
    label: "Toggle log files panel",
    description: "Collapse or expand the log files sidebar",
    keys: [formatModShortcut("\\")]
  },
  {
    id: SHORTCUT_IDS.LOGS_FOCUS_JOB_ID,
    category: "logs",
    label: "Focus job id",
    description: "Focus the job id search box when no log viewer is open",
    keys: [formatModShortcut("F")]
  },
  {
    id: SHORTCUT_IDS.LOGS_FIND,
    category: "logs",
    label: "Find in log",
    description: "Open or close the find bar when a log is open (same key focuses job id when closed)",
    keys: [formatModShortcut("F")]
  },
  {
    id: SHORTCUT_IDS.CHAT_CLEAR_CONTEXT,
    category: "ai",
    label: "Clear chat context",
    description: "Keep the history visible but stop sending it to the model",
    keys: [formatModShortcut("K")]
  },
  {
    id: SHORTCUT_IDS.GLUE_RUN_QUERY,
    category: "glue",
    label: "Run query",
    description: "Execute the current SQL in the active result tab",
    keys: [formatModShortcut("Enter")]
  },
  {
    id: SHORTCUT_IDS.GLUE_RUN_NEW_TAB,
    category: "glue",
    label: "Run in new tab",
    description: "Execute the current SQL in a new result tab",
    keys: [formatModShortcut("Enter", { shift: true })]
  },
  {
    id: SHORTCUT_IDS.GLUE_CYCLE_RESULT_TAB_PREV,
    category: "glue",
    label: "Previous result tab",
    description: "Switch to the previous query result tab",
    keys: [formatModShortcut("←", { alt: true })]
  },
  {
    id: SHORTCUT_IDS.GLUE_CYCLE_RESULT_TAB_NEXT,
    category: "glue",
    label: "Next result tab",
    description: "Switch to the next query result tab",
    keys: [formatModShortcut("→", { alt: true })]
  },
  {
    id: SHORTCUT_IDS.DB_QUERY_TAB_NEW,
    category: "glue",
    label: "New query tab",
    description: "Open another SQL editor in the query workspace",
    keys: [formatModShortcut("N")]
  },
  {
    id: SHORTCUT_IDS.DB_QUERY_TAB_PREVIOUS,
    category: "glue",
    label: "Previous workspace tab",
    description:
      "Step to the tab on the left — in the editor strip or the result strip, whichever you last used",
    keys: [formatModShortcut("[", { shift: true })]
  },
  {
    id: SHORTCUT_IDS.DB_QUERY_TAB_NEXT,
    category: "glue",
    label: "Next workspace tab",
    description:
      "Step to the tab on the right — in the editor strip or the result strip, whichever you last used",
    keys: [formatModShortcut("]", { shift: true })]
  },
  {
    id: SHORTCUT_IDS.DB_QUERY_TAB_CLOSE,
    category: "glue",
    label: "Close workspace tab",
    description:
      "Close the editor or result tab in front — the last tab of either strip stays open",
    keys: [formatModShortcut("W")]
  },
  {
    id: SHORTCUT_IDS.S3_EDIT_PATH,
    category: "s3",
    label: "Edit S3 path",
    description: "Enter a folder path from the browser toolbar or list",
    keys: [formatModShortcut("L")]
  },
  {
    id: SHORTCUT_IDS.S3_FILTER,
    category: "s3",
    label: "Filter loaded items",
    description: "Filter the current folder when the list has focus",
    keys: [formatModShortcut("F")]
  },
  {
    id: SHORTCUT_IDS.S3_RENAME,
    category: "s3",
    label: "Rename",
    description: "Rename the selected file",
    keys: ["F2"]
  },
  {
    id: SHORTCUT_IDS.S3_SAVE,
    category: "s3",
    label: "Save",
    description: "Save the current file from the editor",
    keys: [formatModShortcut("S")]
  },
  {
    id: SHORTCUT_IDS.S3_LIST_MOVE,
    category: "s3",
    label: "Move selection",
    description: "Move up or down in the object list",
    keys: ["↑", "↓"]
  },
  {
    id: SHORTCUT_IDS.S3_LIST_ENTER,
    category: "s3",
    label: "Open",
    description: "Enter the selected folder or focus the file editor",
    keys: ["Enter"]
  },
  {
    id: SHORTCUT_IDS.S3_FOCUS_EDITOR,
    category: "s3",
    label: "Focus editor",
    description: "Move focus from the object list to the file editor",
    keys: ["→"]
  },
  {
    id: SHORTCUT_IDS.S3_FOCUS_LIST,
    category: "s3",
    label: "Focus object list",
    description: "Return to the object list from the start of the document",
    keys: ["←"]
  },
  {
    id: SHORTCUT_IDS.S3_GO_UP,
    category: "s3",
    label: "Go up",
    description: "Navigate to the parent prefix in the current bucket",
    keys: ["Esc"]
  },
  {
    id: SHORTCUT_IDS.S3_FIND,
    category: "s3",
    label: "Find in editor",
    description:
      "Open or close the find panel when the file editor has focus (Esc also closes)",
    keys: [formatModShortcut("F")]
  },
  {
    id: SHORTCUT_IDS.S3_REPLACE,
    category: "s3",
    label: "Replace in editor",
    description:
      "Open find with the replace row when the file is editable (Exclude skips the current match for Replace all)",
    keys: [formatModShortcut("R")]
  },
  {
    id: SHORTCUT_IDS.S3_FIND_NEXT,
    category: "s3",
    label: "Find next",
    description: "Jump to the next match in the open S3 object editor",
    keys: [formatModShortcut("G"), "F3"]
  },
  {
    id: SHORTCUT_IDS.S3_FIND_PREVIOUS,
    category: "s3",
    label: "Find previous",
    description: "Jump to the previous match in the open S3 object editor",
    keys: [formatModShortcut("G", { shift: true }), "⇧F3"]
  },
  {
    id: SHORTCUT_IDS.SUBMIT_JOB,
    category: "submit",
    label: "Submit job",
    description: "Submit the current job configuration to EMR",
    keys: [formatModShortcut("Enter")]
  },
  {
    id: SHORTCUT_IDS.SUBMIT_PREVIEW_JSON,
    category: "submit",
    label: "Preview JSON",
    description: "Open the resolved submit payload preview",
    keys: [formatModShortcut("P", { shift: true })]
  },
  {
    id: SHORTCUT_IDS.SUBMIT_TOGGLE_MODE,
    category: "submit",
    label: "Toggle Template / Source",
    description: "Switch between Template and Source submit modes",
    keys: ["Tab"]
  }
];

function getShortcutKeys(id: ShortcutId) {
  const entry = keyboardShortcuts.find((shortcut) => shortcut.id === id);
  if (!entry) {
    throw new Error(`Unknown shortcut id: ${id}`);
  }
  return entry.keys;
}

export function getShortcutPrimaryKey(id: ShortcutId) {
  return getShortcutKeys(id)[0] ?? "";
}

export function groupKeyboardShortcutsByCategory() {
  return shortcutCategories
    .map((category) => ({
      category,
      shortcuts: keyboardShortcuts.filter((shortcut) => shortcut.category === category.id)
    }))
    .filter((group) => group.shortcuts.length > 0);
}
