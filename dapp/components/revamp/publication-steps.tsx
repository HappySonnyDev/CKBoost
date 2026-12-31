import styles from "./creation-launch-dock.module.css";

export type FourSteps = readonly [string, string, string, string];

export function ProgressWheel({count, steps, label}: {count: number; steps: FourSteps; label: string}) {
  return <div className={styles.wheel} role="progressbar" aria-label={label}
    aria-valuenow={count} aria-valuemax={steps.length}>
    {steps.map((label, index) => {
      const part = index < count ? "complete" : index === count && index > 0 ? "active" : "step";
      return <img key={label} src={`/assets/revamp/creation-${part}${index + 1}.svg`} alt=""/>;
    })}
    <span>{count} / {steps.length}</span>
  </div>;
}

export function LaunchSteps({count, failed, steps, paused, unverified}: {
  count: number; failed: boolean; steps: FourSteps; paused?: boolean; unverified?: boolean;
}) {
  return <ol className={styles.steps}>
    {steps.map((label, index) => {
      const state = index < count ? "done" : index > count ? "queued" : failed ? "failed" : paused || unverified ? "paused" : "active";
      return <li key={label} data-state={state} aria-current={index === count ? "step" : undefined}>
        <span className={styles.indicator} aria-hidden="true">
          {state === "active" && <img src="/assets/revamp/creation-spinner.svg" alt=""/>}
          {state === "done" && <img src="/assets/revamp/contributor-check.svg" alt=""/>}
        </span>
        <span>{label}</span>
        <span className={styles.stepState}>
          {state === "active" ? "In progress" : state === "done" ? "Done" : state === "failed" ? "Stopped" :
            state === "paused" ? unverified ? "Unverified" : "Waiting" : "Queued"}
        </span>
      </li>;
    })}
  </ol>;
}
