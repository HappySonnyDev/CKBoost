import { Marked } from "marked";
import { isRichHtml } from "./rich-text";
import { safeEvidenceUrl } from "./evidence-url";

// Raw block HTML would otherwise leave **bold** and links as literal text.
// Only the editor's one-line paragraph format opts in. Keep fenced code literal
// and pass the result through the same DOM allowlist as every other block.
const markdown=new Marked({extensions:[{
  name:"alignedParagraph",level:"block",
  tokenizer(source){
    const match=/^<p align="(left|center|right|justify)">([^\n]*)<\/p>(?:\n|$)/.exec(source);
    if(match)return {type:"alignedParagraph",raw:match[0],align:match[1],tokens:this.lexer.inlineTokens(match[2])};
  },
  renderer(token){
    return `<p align="${token.align}">${this.parser.parseInline(token.tokens??[])}</p>\n`;
  },
}]});

/** Existing authoring drafts include Markdown and a former inline alignment
 * extension. TinyMCE output must not undergo a second Markdown pass. */
export function descriptionHtml(value: string) {
  // The old Markdown toolbar emitted literal <u> and <p align="..."> tags.
  // TinyMCE wraps inline formatting in a block, including underlined text.
  if (isRichHtml(value) && !/^\s*<(?:p align="|u>)/i.test(value) && !/\n\s*\n\s*[^<\s]/.test(value)) return value;
  return markdown.parse(value, {async:false, breaks:true});
}

export function safeImageData(src: string) {
  return /^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(src) ? src : null;
}

/** Convert only the editing copy. Never write normalized markup back on load.
 * A participant's previous plain answer is literal text, not Markdown. */
export function editorHtml(value: string, plainText: boolean) {
  if (plainText && !isRichHtml(value)) {
    const p = document.createElement("p");
    p.textContent = value;
    return value ? "<p>" + p.innerHTML.replace(/\r?\n/g,"<br>") + "</p>" : "";
  }
  return cleanEditorHtml(plainText ? value : descriptionHtml(value));
}

export function cleanEditorHtml(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  // Restrict input before TinyMCE parses it, including previously stored content.
  const body = template.content;
  body.querySelectorAll("script,style,svg,math,iframe,embed,object,form,input,button,link,meta,base,template,[hidden]").forEach(node=>node.remove());
  for (const element of Array.from(body.querySelectorAll("*"))) {
    for (const attr of Array.from(element.attributes)) {
      if (/^(on|data-mce-)/i.test(attr.name) || /^(srcset|poster|background)$/i.test(attr.name)) element.removeAttribute(attr.name);
    }
    const href = element.getAttribute("href");
    if (href && !safeEvidenceUrl(href)) element.removeAttribute("href");
    const src = element.getAttribute("src");
    if (src && !safeEvidenceUrl(src) && !safeImageData(src)) element.removeAttribute("src");
    if (element.hasAttribute("style") && "style" in element) {
      const {textAlign,paddingLeft} = (element as HTMLElement).style;
      element.removeAttribute("style");
      if (/^(left|right|center|justify)$/.test(textAlign)) (element as HTMLElement).style.textAlign = textAlign;
      if (/^\d{1,3}px$/.test(paddingLeft)) (element as HTMLElement).style.paddingLeft = paddingLeft;
    }
  }
  return template.innerHTML;
}
