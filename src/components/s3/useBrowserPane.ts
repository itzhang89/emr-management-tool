import { useLayoutEffect, useRef, useState } from "react";

const storageKey = "emr-eks:s3-pane-width";
const min = 240;
function recommendedWidth() {
  const width = window.innerWidth;
  return width >= 1600 ? 380 : width >= 1440 ? 340 : width >= 1280 ? 320 : 280;
}
export function useBrowserPane() {
  const ref = useRef<HTMLDivElement>(null);
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem(storageKey)) || undefined);
  const [available, setAvailable] = useState(window.innerWidth);
  const [automatic, setAutomatic] = useState(recommendedWidth);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    function measure() {
      setAvailable(element!.clientWidth || window.innerWidth);
      setAutomatic(recommendedWidth());
    }
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  const max = Math.max(min, Math.min(720, available - 480));
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  const width = clamp(preferred ?? automatic);
  function resize(n?: number) {
    const next = n === undefined ? undefined : clamp(n);
    setPreferred(next);
    if (next) localStorage.setItem(storageKey, String(next));
    else localStorage.removeItem(storageKey);
  }
  return { ref, min, max, width, resize };
}
