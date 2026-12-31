/** User-supplied links may be opened deliberately in an isolated tab. */
export function safeEvidenceUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch { return null; }
}
