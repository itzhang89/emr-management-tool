import { useLayoutEffect, useRef, useState } from "react";

function recommendedWidth(catalog: boolean) {
  const width = window.innerWidth;
  if (catalog) return width >= 1600 ? 340 : width >= 1440 ? 300 : width >= 1280 ? 280 : 260;
  return width >= 1600 ? 380 : width >= 1440 ? 340 : width >= 1280 ? 320 : 280;
}
export function useBrowserPane(catalog = false) {
  const storageKey = catalog ? "emr-eks:catalog-pane-width" : "emr-eks:s3-pane-width";
  const min = catalog ? 220 : 240;
  const ref = useRef<HTMLDivElement>(null);
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem(storageKey)) || undefined);
  const [available, setAvailable] = useState(window.innerWidth);
  const [automatic, setAutomatic] = useState(() => recommendedWidth(catalog));
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    function measure() {
      setAvailable(element!.clientWidth || window.innerWidth);
      setAutomatic(recommendedWidth(catalog));
    }
    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [catalog]);
  const max = Math.max(min, Math.min(catalog ? 520 : 720, available - (catalog ? 500 : 480)));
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
