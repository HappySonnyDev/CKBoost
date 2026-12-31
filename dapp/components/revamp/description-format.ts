export type Selection = {text: string; start: number; end: number};

export const groups = [
  [["undo2","Undo edit"], ["redo2","Redo edit"]],
  [["bold","Bold"], ["italic","Italic"], ["underline","Underline"], ["strikethrough","Strikethrough"]],
  [["link","Insert link"], ["image","Insert image"], ["braces","Code"]],
  [["align-left","Align left"], ["align-center","Align center"], ["align-right","Align right"], ["align-justify","Justify"]],
  [["list","Bulleted list"], ["list-ordered","Numbered list"], ["indent-decrease","Decrease indent"], ["indent-increase","Increase indent"]],
  [["remove-formatting","Clear formatting"]],
] as const;
export type Action = typeof groups[number][number][0];

const marks: Partial<Record<Action, [string, string]>> = {
  bold: ["**","**"], italic: ["_","_"], underline: ["<u>","</u>"],
  strikethrough: ["~~","~~"], braces: ["`","`"],
};

function replace({text,start,end}: Selection, content: string, before = "", after = ""): Selection {
  return {
    text: text.slice(0,start) + before + content + after + text.slice(end),
    start: start + before.length,
    end: start + before.length + content.length,
  };
}

function unwrap(range: Selection, left: string, right: string): Selection | null {
  const {text,start,end} = range;
  const content = text.slice(start,end);
  if (text.slice(0,start).endsWith(left) && text.slice(end).startsWith(right)) {
    return replace({text,start:start-left.length,end:end+right.length},content);
  }
  if (content.length >= left.length + right.length && content.startsWith(left) && content.endsWith(right)) {
    return replace(range,content.slice(left.length,-right.length));
  }
  return null;
}

export function insertUrl(range: Selection, image: boolean, url: string, label: string) {
  const escaped = label.replace(/[\\[\]]/g,"\\$&");
  return replace(range, escaped, image ? "![" : "[", "](" + url.replace(/\(/g,"%28").replace(/\)/g,"%29") + ")");
}

const alignedParagraph = /^<p align="(?:left|center|right|justify)">(.*)<\/p>$/gm;

function unalign(block: Selection) {
  const prior = /<p align="(?:left|center|right|justify)">$/.exec(block.text.slice(0,block.start));
  return prior ? unwrap(block,prior[0],"</p>") ?? block : block;
}

export function format(range: Selection, action: Action): Selection {
  const {text,start,end} = range;
  const selected = text.slice(start,end);
  const mark = marks[action];
  if (mark) {
    if (action === "braces" && selected.includes("\n")) {
      return unwrap(range,"```\n","\n```") ?? replace(range,selected,"```\n","\n```");
    }
    return unwrap(range,...mark) ?? replace(range,selected,...mark);
  }
  const from = text.slice(0,start).lastIndexOf("\n")+1;
  const newline = text.indexOf("\n",end);
  const to = selected.endsWith("\n") ? end-1 : newline < 0 ? text.length : newline;
  const block = {text,start:from,end:to};
  const content = text.slice(from,to);
  if (action === "remove-formatting") {
    let target = selected ? range : block;
    // A toolbar action keeps its content selected, leaving the delimiters outside.
    let prior: Selection;
    do {
      prior = target;
      target = unalign(target);
      for (const pair of Object.values(marks)) target = unwrap(target,...pair) ?? target;
    } while (target !== prior);
    return replace(target,target.text.slice(target.start,target.end)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g,"$1")
      .replace(/^(?:[ \t]*(?:[-*+] |\d+\. |#{1,6} |>[ ]?))+/gm,"")
      .replace(alignedParagraph,"$1")
      .replace(/<\/?u>/gi,"")
      .replace(/(\*\*|~~|`+|\*|_)(.+?)\1/g,"$2"));
  }
  if (action.startsWith("align-")) {
    const align = action.slice(6);
    const plain = content.replace(alignedParagraph, "$1");
    const before = align === "left" ? "" : `<p align="${align}">`;
    if (!plain.includes("\n")) {
      const next = replace(block,plain,before,before ? "</p>" : "");
      const offset = from + (content.match(/^<p align="(?:left|center|right|justify)">/)?.[0].length ?? 0);
      const position = (index:number) => next.start + Math.max(0,Math.min(plain.length,index-offset));
      return {...next,start:position(start),end:position(end)};
    }
    if (!before) return replace(block,plain);
    return replace(block,plain.split("\n").map(line=>line ? before + line + "</p>" : "").join("\n"));
  }
  const lines = content.split("\n");
  const numbered = action === "list-ordered";
  const remove = lines.every(line => (numbered ? /^\s*\d+\. / : /^\s*[-*+] /).test(line));
  const result = lines.map((line,index) => {
    if (action === "indent-increase") return "  "+line;
    if (action === "indent-decrease") return line.replace(/^( {1,2}|\t)/,"");
    const prefix = remove ? "" : numbered ? (index+1)+". " : "- ";
    return line.replace(/^(\s*)(?:[-*+] |\d+\. )?/, "$1"+prefix);
  }).join("\n");
  const next = replace(block,result);
  if (start === end) next.start = next.end = Math.max(from,start+result.length-content.length);
  return next;
}
