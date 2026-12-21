import { useRef, type DOMAttributes, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { isFocusTraversalKey, isImeComposing } from "@/lib/keyboardShortcut";

type OverlayFocusHandlers = Pick<DOMAttributes<HTMLDivElement>, "onKeyDownCapture" | "onPointerDownCapture"> & {
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onCloseAutoFocus?: (event: Event) => void;
};

export function useOverlayFocus(handlers: OverlayFocusHandlers, preventTab = false) {
  const closingWithEscape = useRef(false);

  return {
    onEscapeKeyDown(event: KeyboardEvent) {
      handlers.onEscapeKeyDown?.(event);
      closingWithEscape.current = !event.defaultPrevented;
    },
    onCloseAutoFocus(event: Event) {
      if (closingWithEscape.current) event.preventDefault();
      closingWithEscape.current = false;
      handlers.onCloseAutoFocus?.(event);
    },
    onPointerDownCapture(event: ReactPointerEvent<HTMLDivElement>) {
      closingWithEscape.current = false;
      handlers.onPointerDownCapture?.(event);
    },
    onKeyDownCapture(event: ReactKeyboardEvent<HTMLDivElement>) {
      if (event.key !== "Escape") closingWithEscape.current = false;
      handlers.onKeyDownCapture?.(event);
      if (preventTab && isFocusTraversalKey(event) && !isImeComposing(event)) {
        // Radix's focus scope wraps Tab at the ends of the overlay.
        event.preventDefault();
        event.stopPropagation();
      }
    }
  };
}
