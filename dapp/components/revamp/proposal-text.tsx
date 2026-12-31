import {safeEvidenceUrl} from "./submission-evidence";
import {RevampTag} from "./ui";
import detail from "./proposal-receipt.module.css";

export function ProposalTags({tags}: {tags: readonly string[]}) {
  if (!tags.length) return null;
  return (
    <div className={detail.tags} role="group" aria-label="Contribution tags">
      {tags.map((tag, index) => <RevampTag key={index}>{tag}</RevampTag>)}
    </div>
  );
}

// Local descriptions are plain text. Link only standalone web URLs, never
// interpret pasted markup or load remote resources when opening a proposal.
export function ProposalText({text}: {text: string}) {
  return (
    <p style={{whiteSpace: "pre-wrap"}}>
      {text.split(/(\r?\n)/).map((line, index) => {
        const url = /^https?:\/\/\S+$/i.test(line) && safeEvidenceUrl(line);
        return url ? <a key={index} href={url} target="_blank" rel="noopener noreferrer">{line}</a> : line;
      })}
    </p>
  );
}
