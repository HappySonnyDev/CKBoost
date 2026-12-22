import {redirect} from "next/navigation";
import {QaIdentityPage} from "@/components/revamp/qa-identity-page";

export default function ProfileIdentityPage() {
  if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1") redirect("/identity");
  return <QaIdentityPage />;
}
