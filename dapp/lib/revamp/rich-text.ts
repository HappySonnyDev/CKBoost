/** Submission v1 used the same response field for plain text and TinyMCE HTML.
 * Do not interpret arbitrary angle brackets, Markdown or file JSON as markup. */
export function isRichHtml(value: string): boolean {
  return /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:p|a|div|span|br|h[1-6]|b|strong|i|em|s|strike|del|u|ol|ul|li|blockquote|pre|code|hr|img|table|details|figure|video|audio)(?=[\s/>])/i.test(value);
}

export function richTextHasContent(value: string): boolean {
  const clean = value.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  return !!clean.replace(/<\/?[a-z][^>]*>/gi, "").replace(/&(?:nbsp|#160|#x0*a0);|[\u200b\ufeff]/gi, "").trim()
    || /<(?:img|video|audio)\b[^>]*\ssrc\s*=\s*["']?(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i.test(clean);
}
