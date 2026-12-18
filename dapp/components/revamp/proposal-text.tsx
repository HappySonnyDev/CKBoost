import {safeEvidenceUrl} from "./submission-evidence";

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
