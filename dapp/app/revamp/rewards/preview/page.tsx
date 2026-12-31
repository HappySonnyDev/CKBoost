import {notFound} from "next/navigation";
import {RewardPreviewApp} from "@/components/revamp/reward-preview-app";

/** Design acceptance only: absent from every production build, including hosted previews. */
export default function RewardPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <RewardPreviewApp/>;
}
