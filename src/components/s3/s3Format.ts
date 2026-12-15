import type { S3ObjectEntry } from "@/types/domain";
export function formatObjectListMeta(object: S3ObjectEntry, today?: string, yesterday?: string) {
  const parts = [formatBytes(object.size)];
  const modified = formatS3Timestamp(object.lastModified);
  if (modified && today && yesterday && object.lastModified && !Number.isNaN(Date.parse(object.lastModified))) {
    const now = new Date();
    const date = modified.slice(0, 10);
    const current = formatS3Timestamp(now.toISOString())!.slice(0, 10);
    now.setDate(now.getDate() - 1);
    const previous = formatS3Timestamp(now.toISOString())!.slice(0, 10);
    const label = date === current ? today : date === previous ? yesterday : date;
    parts.push(label + " " + modified.slice(11, 16));
  } else if (modified) parts.push(modified);
  return parts.join(" · ");
}
export function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatS3Timestamp(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
