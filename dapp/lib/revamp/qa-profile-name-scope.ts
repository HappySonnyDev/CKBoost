import { qaTelegramEnabled } from "./qa-telegram";

export function qaNameEnabled(host: string) {
  return process.env.NODE_ENV === "development" && host === "localhost:9014" && qaTelegramEnabled();
}
