// WebKit maps one non-precise wheel tick to 40 pixels and reports it as
// 120 in wheelDeltaY. Fractional deltas and other pixel gestures stay native.
const WHEEL_STEP = 40;
const ANIMATION_MS = 110;

function wheelDistance(event: WheelEvent, viewport: HTMLElement): number {
  const mode = event.deltaMode;
  const { deltaX, deltaY } = event;
  if (
    event.defaultPrevented || !event.cancelable || !Number.isFinite(deltaY) ||
    deltaY === 0 || deltaX !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey
  ) return 0;

  if (mode === WheelEvent.DOM_DELTA_LINE) return deltaY * WHEEL_STEP;
  if (mode === WheelEvent.DOM_DELTA_PAGE) return deltaY * viewport.clientHeight;

  const ticks = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
  return ticks && ticks % 120 === 0 && deltaY === -(ticks / 120) * WHEEL_STEP ? deltaY : 0;
}

function hasNestedScroller(event: WheelEvent, viewport: HTMLElement): boolean {
  for (const target of event.composedPath()) {
    if (target === viewport) break;
    if (
      target instanceof HTMLElement &&
      target.scrollHeight > target.clientHeight &&
      /^(auto|scroll|overlay)$/.test(getComputedStyle(target).overflowY)
    ) return true;
  }
  return false;
}

export function smoothTranscriptWheel(viewport: HTMLElement, onScrollUp: () => void): () => void {
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let frame: number | null = null;
  let start = 0;
  let end = 0;
  let lastPosition = 0;
  let direction = 0;
  let startedAt: number | null = null;

  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };

  const animate = (now: number) => {
    // A drag, keyboard scroll or a session update can move the viewport.
    if (viewport.scrollTop !== lastPosition) {
      frame = null;
      return;
    }

    startedAt ??= now - 16;
    const progress = Math.min((now - startedAt) / ANIMATION_MS, 1);
    const eased = 1 - (1 - progress) ** 2;
    viewport.scrollTop = start + (end - start) * eased;
    lastPosition = viewport.scrollTop;
    frame = progress < 1 ? requestAnimationFrame(animate) : null;
  };

  const handleWheel = (event: WheelEvent) => {
    const delta = wheelDistance(event, viewport);
    if (!delta || reducedMotion?.matches || hasNestedScroller(event, viewport)) {
      stop();
      return;
    }

    const max = viewport.scrollHeight - viewport.clientHeight;
    if (max <= 0) return;
    const current = Math.max(0, Math.min(viewport.scrollTop, max));
    const nextDirection = Math.sign(delta);
    const base = frame !== null && direction === nextDirection && viewport.scrollTop === lastPosition
      ? end
      : current;
    const next = Math.max(0, Math.min(base + delta, max));
    if (next === current) {
      stop();
      return;
    }

    event.preventDefault();
    if (delta < 0) onScrollUp();
    start = current;
    end = next;
    direction = nextDirection;
    lastPosition = viewport.scrollTop;
    startedAt = null;
    frame ??= requestAnimationFrame(animate);
  };

  viewport.addEventListener("wheel", handleWheel, { passive: false });
  viewport.addEventListener("pointerdown", stop);
  viewport.addEventListener("keydown", stop);
  reducedMotion?.addEventListener("change", stop);
  return () => {
    stop();
    viewport.removeEventListener("wheel", handleWheel);
    viewport.removeEventListener("pointerdown", stop);
    viewport.removeEventListener("keydown", stop);
    reducedMotion?.removeEventListener("change", stop);
  };
}
