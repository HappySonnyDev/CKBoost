// Register before any catch-all TSX loader. Keep the original localhost
// components and all transaction reconstruction + signature checks intact.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const host = "ckboost-revamp-qa.netlify.app";
const changes = {
  "qa-profile-name-scope.ts": [
    ['process.env.NODE_ENV === "development" && host === "localhost:9014"',
      `typeof window !== "undefined" && window.location.origin === "https://${host}" && host === "${host}"`],
  ],
  "qa-onboarding-transactions.ts": [
    ["http://localhost:9014", "https://" + host],
    ["on localhost:9014.", "on " + host + "."],
    ["http://127.0.0.1:9091/", "/api/qa/ssri"],
  ],
  "site-shell.tsx": [
    ['process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA',
      'process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA'],
  ],
  "profile-page.tsx": [
    ['process.env.NODE_ENV === "development" && qaClaims', "qaClaims"],
  ],
  "qa-onboarding.tsx": [
    ['const response = await fetch(avatarUrl(avatar), {',
      `if (upload && !window.confirm("Publish this cropped test image to QA? Anyone with its ID can view it, even if you cancel signing. Do not upload personal photos. For privacy, use a preset avatar."))
      throw new Error("Upload cancelled. Go back to choose a preset avatar. No signature was requested.");
    const response = await fetch(avatarUrl(avatar), {`],
    ['headers:{"Content-Type":"image/jpeg"}',
      'headers:{"Content-Type":"image/jpeg","X-QA-Publish-Avatar":"public-crop-v1"}'],
    ['The local QA server saves the cropped photo before the wallet opens, even if you cancel.',
      'The cropped image will be publicly accessible by its ID on QA before signing, even if you cancel.'],
    ['The cropped photo is stored on this local QA server.',
      'Anyone with the image ID can view this publicly stored QA photo.'],
    ['const transactions =', 'import {ImportProfile, ExportProfile, refreshMember} from "@/scripts/qa-host/onboarding-receipt";\nconst transactions ='],
    ['const saved = savedOnboarding(actor, localStorage);',
      'const saved = await refreshMember(signer.client, actor, savedOnboarding(actor, localStorage), () => session.current === id);'],
    ['if (success === "self")', `if (!open && signer && isAdmin && !home && !success && qaNameEnabled(location.host))
      return <ImportProfile signer={signer} onLoaded={() => setRetry(n => n + 1)} />;
    if (success === "self")`],
    ['Your signature is saved. Switch to QA Account 1 in this browser to review and co-sign.',
      'Your signature is saved. Switch to the QA administrator in this browser or privately share the receipt with the QA administrator. Reopen My profile after submission to check confirmation.'],
    ['QA Account 1 must co-sign after you sign.', 'The QA administrator must co-sign. Use a preset avatar if photo storage is unavailable.'],
    ['<code>{plan.transactionHash}</code>', `<code>{plan.transactionHash}</code>
      {waiting && own && plan.phase === "owner-signed" && <ExportProfile plan={plan} signer={signer} />}`],
  ],
};

export function setupOnboarding(build) {
  build.onLoad({filter: /\/revamp\/(qa-profile-name-scope\.ts|qa-onboarding-transactions\.ts|site-shell\.tsx|profile-page\.tsx|qa-onboarding\.tsx)$/},
    async ({path}) => {
      let contents = await readFile(path, "utf8");
      for (const [from, to] of changes[basename(path)]) {
        if (contents.split(from).length !== 2) throw Error("Review hosted onboarding adapter for " + basename(path));
        contents = contents.replace(from, () => to);
      }
      if (path.endsWith("/qa-onboarding.tsx")) contents = contents.replaceAll("local QA server", "QA server")
        .replace("local QA photo service", "QA photo service");
      return {contents, loader: path.endsWith("tsx") ? "tsx" : "ts"};
    });
}
