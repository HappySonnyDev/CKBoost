export const branch = "codex/ckboost-revamp";
export const repo = "https://github.com/HappySonnyDev/CKBoost.git";
export const site = "0666e979-ff70-45ab-8ad2-cc385406114b";
export const url = "https://ckboost-revamp-qa.netlify.app";

export function isFork(remote) {
  return /^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)HappySonnyDev\/CKBoost(?:\.git)?\/?$/i.test(remote);
}

// Netlify calls the primary URL of this independent QA site "production".
// Validate the full ref and the checkout even when Git checks out detached HEAD.
export function checkNetlify(env, commit) {
  if (env.NETLIFY !== "true" || env.SITE_ID !== site || env.URL !== url ||
      env.CONTEXT !== "production" || env.BRANCH !== branch ||
      (env.HEAD && env.HEAD !== branch) || env.PULL_REQUEST !== "false" ||
      env.REVIEW_ID || env.NETLIFY_PREVIEW_SERVER || env.INCOMING_HOOK_URL ||
      !isFork(env.REPOSITORY_URL) || !/^[0-9a-f]{40}$/.test(commit) || env.COMMIT_REF !== commit) {
    throw Error("Refusing to build outside the dedicated CKBoost QA project and branch.");
  }
}

export function checkRevision(commit, remote) {
  const [tip, ref, ...extra] = remote.trim().split("\t");
  if (!/^[0-9a-f]{40}$/.test(tip) || ref !== "refs/heads/" + branch || extra.length) {
    throw Error("Cannot verify a single QA branch tip. Publication stopped.");
  }
  if (tip !== commit) {
    throw Error(`QA branch changed from ${commit.slice(0, 12)} to ${tip.slice(0, 12)}. Skipping stale build.`);
  }
}
