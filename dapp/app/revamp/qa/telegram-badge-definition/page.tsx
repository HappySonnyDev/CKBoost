import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { qaTelegramEnabled } from "@/lib/revamp/qa-telegram";
import { QaTelegramDefinitionPage } from "@/components/revamp/qa-first-win-definition-page";

export const dynamic = "force-dynamic";

export default async function Page() {
  if (process.env.NODE_ENV !== "development" || (await headers()).get("host") !== "localhost:9014" ||
    !qaTelegramEnabled()) notFound();
  return <QaTelegramDefinitionPage />;
}
