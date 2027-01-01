export const formatDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });

/** `850` → "850 ms", `16010` → "16.0 s". */
export const formatDuration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** "just now", "12 s ago", "5 min ago", "3 h ago", then the full date and time. */
export function formatRelative(iso: string, now: number) {
  const seconds = Math.round((now - new Date(iso).getTime()) / 1000);
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return formatDateTime(iso);
}

/** `driving_licence` → "Driving licence". */
export const humanize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll("_", " ");

/** `dateOfBirth` → "Date of birth", `line1` → "Line 1". */
export const labelFromKey = (key: string) => humanize(key.replace(/[A-Z]|\d+/g, (part) => ` ${part.toLowerCase()}`));
