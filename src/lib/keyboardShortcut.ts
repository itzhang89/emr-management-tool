export function isMacPlatform() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPod|iPad/i.test(navigator.platform);
}

/**
 * True while an IME composition is in flight — the user is picking a candidate,
 * not committing an action. An Enter that confirms a Chinese/Japanese/Korean
 * word arrives as a keydown with `key === "Enter"`, so a naive Enter handler
 * would send the message on the keystroke that was only meant to accept the
 * word. `isComposing` is the standard signal; `keyCode === 229` is the legacy
 * fallback some IME/browser combinations still emit instead.
 */
export function isImeComposing(
  event: { keyCode?: number; isComposing?: boolean; nativeEvent?: { isComposing?: boolean } }
) {
  return (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === 229
  );
}

export function isFocusTraversalKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">
) {
  return event.key === "Tab" && !event.metaKey && !event.ctrlKey && !event.altKey;
}

function modKeyLabel() {
  return isMacPlatform() ? "⌘" : "Ctrl";
}

export function formatModShortcut(
  key: string,
  options?: {
    shift?: boolean;
    alt?: boolean;
  }
) {
  const parts = [modKeyLabel()];
  if (options?.shift) parts.push(isMacPlatform() ? "⇧" : "Shift");
  if (options?.alt) parts.push(isMacPlatform() ? "⌥" : "Alt");
  parts.push(key);
  return parts.join("+");
}

export function formatShortcutsHelpLabel() {
  return formatModShortcut("/", { shift: true });
}

export function isShortcutsHelpKey(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey">
) {
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || !event.shiftKey) return false;

  return event.key === "/" || event.code === "Slash" || event.key === "?" || event.key === "¿";
}

export function isSidebarToggleKey(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  const mod = event.metaKey || event.ctrlKey;
  if (!mod || event.shiftKey || event.altKey) return false;

  return event.key === "/" || event.code === "Slash";
}

/** Shift is required, not forbidden: the tab cycle is the shifted page cycle. */
function hasTabShortcutModifiers(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  const mod = event.metaKey || event.ctrlKey;
  return mod && event.shiftKey && !event.altKey;
}

function hasPrimaryModShortcutModifiers(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  const mod = event.metaKey || event.ctrlKey;
  return mod && !event.shiftKey && !event.altKey;
}

export function isAccountSwitchKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "e" || event.key === "E";
}

export const settingsShortcutKey = ",";

export function isSettingsShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  return hasPrimaryModShortcutModifiers(event) && event.key === settingsShortcutKey;
}

export const navigationDigits = [..."123456789"];

export function getPageNavigationIndex(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return null;
  const index = navigationDigits.indexOf(event.key);
  return index < 0 ? null : index + 1;
}

export function isPageCyclePreviousKey(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "[" || event.code === "BracketLeft";
}

export function isPageCycleNextKey(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "]" || event.code === "BracketRight";
}

/**
 * ⌘⇧[ and ⌘⇧] — the page cycle's shift-carrying counterpart, for moving between
 * the tabs inside a page (AppShell owns ⌘[ / ⌘] for pages).
 */
export function isTabCyclePreviousKey(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasTabShortcutModifiers(event)) return false;

  return event.key === "[" || event.code === "BracketLeft";
}

export function isTabCycleNextKey(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasTabShortcutModifiers(event)) return false;

  return event.key === "]" || event.code === "BracketRight";
}

/** ⌘N — open a new (empty) log tab. */
export function isNewTabKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "n" || event.key === "N";
}

/** ⌘W — close the tab in front. */
export function isCloseTabKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "w" || event.key === "W";
}

export function isFocusSearchKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "f" || event.key === "F";
}

export function isClearContextKey(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">
) {
  if (!hasPrimaryModShortcutModifiers(event)) return false;

  return event.key === "k" || event.key === "K";
}

/** Portalled dialogs and menus own keyboard navigation while open. */
export function historyShortcutBlocked(event: KeyboardEvent) {
  return event.defaultPrevented || isImeComposing(event) ||
    !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper] [role="listbox"]');
}
