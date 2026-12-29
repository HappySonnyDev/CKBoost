import { RevampSkeleton } from "./ui";
import shared from "./revamp.module.css";
import styles from "./submission-review.module.css";

// Keep the same footprint during the lazy import, wallet checks and queue scan.
export function SubmissionReviewLoading({checking = false}: {checking?: boolean}) {
  return <div className={styles.reviewLoading} aria-busy="true">
    {!checking && <span role="status" className={shared.srOnly}>Loading submissions…</span>}
    <div className={styles.toolbar} aria-hidden="true">
      <span className={`${styles.questSelect} ${shared.skeletonLine}`}/>
      <span className={shared.skeletonLine}/>
      <span className={shared.skeletonLine}/>
    </div>
    <RevampSkeleton lines={5}/>
  </div>;
}
