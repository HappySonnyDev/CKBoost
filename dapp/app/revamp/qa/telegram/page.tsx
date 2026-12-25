import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { qaTelegramEnabled } from "@/lib/revamp/qa-telegram";
import { QaTelegramPage } from "@/components/revamp/qa-telegram-page";

export const dynamic = "force-dynamic";

export default async function Page() {
  const host = (await headers()).get("host") ?? "";
  if (!qaTelegramEnabled() || !/^(?:localhost|127\.0\.0\.1):900[45]$/.test(host)) notFound();
  return <QaTelegramPage/>;
}
