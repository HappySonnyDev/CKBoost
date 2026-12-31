import { isNostrSubmissionData } from "@/types/submission";
import { normalizePermissionHash } from "./campaign-permissions";
import { isRichHtml, richTextHasContent } from "./rich-text";

export interface ContributorTask { title?: string; description?: string; type?: string; proof_required?: string; required_response?: boolean }
export type ContributorResponses = Record<number, string>;
export function contributorTasks(tasks: readonly ContributorTask[]): readonly ContributorTask[] { return tasks.length ? tasks : [{title:"Your response",type:"Text",description:"Provide evidence that you completed this quest."}]; }
export function responseHasContent(value: string): boolean {
  return richTextHasContent(value);
}
export function contributorFieldKind(task: ContributorTask): "link" | "file" | "social" | "text" {
  const type = (task.type ?? "").toLowerCase();
  if (/file|image|upload|attachment/.test(type)) return "file";
  if (/link|url/.test(type)) return "link";
  if (/social|telegram|twitter|discord/.test(type)) return "social";
  return "text";
}
/** Old TinyMCE answers may contain multiple links, captions or images even
 * for a single Link/File task. Choose the editing mode from the saved evidence
 * once, so clearing the editor doesn't unmount it or discard its undo history. */
export function legacyRichFields(responses: ContributorResponses): ReadonlySet<number> {
  return new Set(Object.entries(responses).filter(([,value])=>isRichHtml(value)).map(([field])=>Number(field)));
}
export function validateContributorResponses(tasks: readonly ContributorTask[], responses: ContributorResponses, richFields?: ReadonlySet<number>): Record<number, string> {
  const errors: Record<number, string> = {};
  let answered = false;
  tasks.forEach((task, index) => {
    const response = responses[index] ?? "";
    if (!responseHasContent(response)) {
      if (task.required_response === true) errors[index] = "This response is required.";
      return;
    }
    answered = true;
    const kind = contributorFieldKind(task);
    if (richFields?.has(index) && isRichHtml(response)) return;
    if ((kind==="link" || kind==="file") && !(kind==="file" && isContributorFile(response))) {
      try { const url = new URL(response.trim()); if (!["https:","http:"].includes(url.protocol)) throw new Error(); }
      catch { errors[index] = "Enter a public HTTP or HTTPS link."; }
    }
  });
  if (!answered && !Object.keys(errors).length) errors[0] = "Provide at least one response for this quest.";
  return errors;
}
export const MAX_CONTRIBUTOR_FILE_BYTES = 10 * 1024 * 1024;
export function isContributorFile(value: string): boolean {
  try {
    const file=JSON.parse(value) as Record<string,unknown>;
    if(file.format!=="ckboost-file" || typeof file.name!=="string" || typeof file.type!=="string" || typeof file.size!=="number" || !Number.isSafeInteger(file.size) || file.size<=0 || file.size>MAX_CONTRIBUTOR_FILE_BYTES || typeof file.data_url!=="string" || file.data_url.length>Math.ceil(MAX_CONTRIBUTOR_FILE_BYTES*4/3)+256)return false;
    const encoded=/^data:[^;,]*;base64,([A-Za-z0-9+/]*={0,2})$/.exec(file.data_url)?.[1];
    if(!encoded || encoded.length%4!==0)return false;
    const decodedBytes=encoded.length*3/4-(encoded.endsWith("==")?2:encoded.endsWith("=")?1:0);
    return decodedBytes===file.size;
  } catch {return false;}
}
/** Decode stored answers before applying the current quest's field count.
 * A direct answer belongs to the first field even if new prompts were added. */
export function submissionResponses(content: string): string[] | null {
  const text = content.trim();
  if (!text || text.startsWith("nevent1")) return null;
  if (text.startsWith("{")) {
    try {
      const value: unknown = JSON.parse(text);
      if (isNostrSubmissionData(value)) return value.subtasks.map(task => task.response);
    } catch { /* A literal answer can also start with a brace. */ }
  }
  return [content];
}
export function parseContributorResponses(content: string, count: number): ContributorResponses | null {
  const answers = submissionResponses(content);
  return answers && count ? Object.fromEntries(answers.slice(0,count).entries()) : null;
}
export function contributorDraftKey(protocol: string, account: string, campaign: string, questId: number): string {
  const ids = [protocol,account,campaign].map(normalizePermissionHash);
  if (ids.some(id => !id) || !Number.isSafeInteger(questId) || questId < 0) throw new Error("A complete account, protocol, campaign and quest identity is required.");
  return `ckboost:revamp:quest-draft:v1:${ids.join(":")}:${questId}`;
}
export function readContributorDraft(value: string | null, count: number): ContributorResponses | null {
  if (!value || value.length > 20_000_000) return null;
  try {
    const data: unknown = JSON.parse(value);
    if (!data || typeof data !== "object" || (data as {version?:unknown}).version !== 1) return null;
    const responses = (data as {responses?:unknown}).responses;
    if (!responses || typeof responses !== "object" || Array.isArray(responses)) return null;
    const result: ContributorResponses = {};
    for (const [key,response] of Object.entries(responses)) {
      const index = Number(key);
      if (!Number.isInteger(index) || index < 0 || index >= count || typeof response !== "string") return null;
      result[index] = response;
    }
    return result;
  } catch { return null; }
}
export function buildContributorSubmission(tasks: readonly ContributorTask[], responses: ContributorResponses, timestamp = Date.now()): string {
  return JSON.stringify({format:"json", version:"1.0", timestamp, subtasks:tasks.map((task,index) => ({title:task.title || `Task ${index+1}`, description:task.description, type:task.type, proof_required:task.proof_required, response:responses[index] ?? ""}))});
}
