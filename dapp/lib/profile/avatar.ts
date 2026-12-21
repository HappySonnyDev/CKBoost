/** Only stable, locally resolvable references may be read from a profile. */
export const avatarPresets = [
  { id: "kai", label: "Kai", file: "kai-studio-headphones", background: "#31615f" },
  { id: "ren", label: "Ren", file: "ren-bob-cut", background: "#634b78" },
  { id: "sam", label: "Sam", file: "sam-knit-cap", background: "#805345" },
  { id: "zuri", label: "Zuri", file: "zuri-high-bun", background: "#32566d" },
  { id: "ari", label: "Ari", file: "ari-square-frames", background: "#43517c" },
] as const;

export const isPhoto = (value: string) => /^sha256:[a-f0-9]{64}$/.test(value);
export const isProfileAvatar = (value: unknown): value is string =>
  typeof value === "string" && (avatarPresets.some(p => p.id === value) || isPhoto(value));

export function avatarUrl(value: string) {
  const preset = avatarPresets.find(p => p.id === value);
  if (preset) return "/assets/revamp/onboarding/" + preset.file + ".svg";
  if (isPhoto(value)) return "/revamp/qa/avatar/" + value.slice(7);
  throw new Error("Choose a valid avatar.");
}

export const MAX_PHOTO_BYTES = 64 * 1024;
export async function identifyCrop(data: string) {
  const prefix = "data:image/jpeg;base64,";
  if (!data.startsWith(prefix) || data.length > prefix.length + Math.ceil(MAX_PHOTO_BYTES / 3) * 4)
    throw new Error("Choose a smaller photo.");
  const bytes = Uint8Array.from(atob(data.slice(prefix.length)), c => c.charCodeAt(0));
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new Error("Choose a smaller photo.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return {bytes, avatar: "sha256:" + Array.from(digest, n => n.toString(16).padStart(2, "0")).join("")};
}
