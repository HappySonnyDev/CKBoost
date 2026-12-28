import { buildQuestResponseEntries } from "@/lib/utils/submission-export";
import { safeEvidenceUrl } from "./evidence-url";
import { isRichHtml } from "./rich-text";

type ReviewQuest = Parameters<typeof buildQuestResponseEntries>[0];

/** Match the contributor editor when a legacy unwrapped answer is read against
 * a quest that now has multiple fields. Only trust organizer-provided prompts. */
export function reviewAnswers(quest: ReviewQuest, content: string) {
  const tasks = quest?.sub_tasks ?? [];
  const legacy = tasks.length > 1 && isRichHtml(content);
  return buildQuestResponseEntries(quest, content).map(({response}, index) => {
    const task = tasks[index];
    return {
      task,
      title: task ? task.title || `Subtask ${index + 1}` : tasks.length ? "Additional response" : "Response",
      response: legacy && index === 0 ? content : response,
    };
  });
}

const omitted = new Set([
  "script", "style", "noscript", "template", "iframe", "object", "embed", "svg", "math",
  "form", "button", "input", "select", "textarea", "canvas", "audio", "video",
]);

function withUrl(label: string, value: string | null): string {
  const url = value && safeEvidenceUrl(value);
  if (!url || safeEvidenceUrl(label) === url) return label;
  return label ? `${label} (${url})` : url;
}

/** Never attach untrusted nodes to the document. Template contents are inert,
 * including external resources. The only output is text for copy and export. */
function richAnswerText(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;

  function children(parent: Node, level = 0, verbatim = false, depth = 0): string {
    if (depth > 100) return "";
    return Array.from(parent.childNodes, node => {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = (node.nodeValue ?? "").replaceAll("\u00a0", " ");
        return verbatim ? value : value.replace(/[\t\r\n ]+/g, " ");
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const element = node as HTMLElement;
      const tag = element.localName;
      if (omitted.has(tag) || element.hidden || element.namespaceURI !== "http://www.w3.org/1999/xhtml") return "";
      if (tag === "br") return "\n";
      if (tag === "hr") return "\n---\n";
      if (tag === "img") {
        const alt = (element.getAttribute("alt") || element.title || "").trim();
        return withUrl(alt ? `[Image: ${alt}]` : "[Image]", element.getAttribute("src"));
      }
      if (tag === "a") return withUrl(children(node, level, verbatim, depth + 1).trim(), element.getAttribute("href"));
      if (tag === "ol" || tag === "ul") {
        const list = element as HTMLOListElement;
        const items = Array.from(list.children).filter((item): item is HTMLLIElement => item.localName === "li" && !item.hasAttribute("hidden"));
        let index = list.hasAttribute("start") ? list.start : list.reversed ? items.length : 1;
        const lines = items.map(item => {
          if (item.hasAttribute("value")) index = item.value;
          const prefix = tag === "ol" ? `${index}. ` : "• ";
          index += list.reversed ? -1 : 1;
          return "  ".repeat(Math.min(level, 12)) + prefix + children(item, level + 1, false, depth + 1).trim().replace(/\n{2,}/g, "\n");
        });
        return "\n" + lines.join("\n") + "\n";
      }
      if (tag === "tr") {
        const cells = Array.from((element as HTMLTableRowElement).cells, cell => children(cell, level, false, depth + 1).trim().replace(/\n+/g, " / "));
        return "\n" + cells.join(" | ");
      }
      const text = children(node, level, verbatim || tag === "pre" || tag === "code", depth + 1);
      if (tag === "pre") return "\n" + text + "\n";
      if (tag === "blockquote") return "\n" + text.trim().replace(/^/gm, "> ") + "\n";
      if (/^(p|h[1-6]|div|section|article|caption|table|details|summary)$/.test(tag)) return "\n" + text.trim() + "\n";
      return text;
    }).join("");
  }

  return children(template.content).replace(/\n +\n/g, "\n\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+|\n+$/g, "");
}

/** Apply only to an individual response after resolving its Nostr envelope.
 * Never put this value back in a draft or send it to the signing flow. */
export function readableAnswer(value: string): string {
  const text = value.trim();
  if (text.startsWith("{")) {
    try {
      const file = JSON.parse(text);
      if (file?.format === "ckboost-file" && typeof file.name === "string") return `[File: ${file.name}]`;
      const source = file?.url ?? file?.src;
      if (typeof source === "string" && safeEvidenceUrl(source)) {
        const name = file.name ?? file.filename;
        return withUrl(typeof name === "string" ? name : "", source);
      }
    } catch { /* Leave literal JSON and source examples intact. */ }
  }
  return isRichHtml(text) && typeof document !== "undefined" ? richAnswerText(text) : text;
}
