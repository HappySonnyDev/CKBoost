import {cleanEditorHtml, editorHtml} from "../rich-html";
import {richTextHasContent} from "../rich-text";

describe("TinyMCE editing copies", () => {
  it("preserves literal user answers, including code, Markdown and line breaks", () => {
    expect(editorHtml("a < b\r\n**literal** & <script>",true))
      .toBe("<p>a &lt; b<br>**literal** &amp; &lt;script&gt;</p>");
    expect(editorHtml("<p>**literal**</p>",true)).toBe("<p>**literal**</p>");
    expect(editorHtml("<p>**literal**</p>",false)).toBe("<p>**literal**</p>");
  });
  it("recovers authoring drafts beginning with inline underline without rewriting literal answers", () => {
    const source="<u>First</u>\n**Second**";
    expect(editorHtml(source,false)).toMatch(/<u>First<\/u><br>\s*<strong>Second<\/strong>/);
    expect(editorHtml(source,true)).toBe(source);
  });
  it("recovers mixed Markdown, aligned paragraphs and numbered lists from old drafts", () => {
    const source='<p align="center">**Hi**</p>\n\n1. Read\n2. [Send](https://example.test/guide)';
    const html=editorHtml(source,false);
    expect(html).toContain('<p align="center"><strong>Hi</strong></p>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<a href="https://example.test/guide">Send</a>');
  });
  it("keeps safe image URLs, code, alignment and tables without interpreting handlers or TinyMCE internals", () => {
    const html = cleanEditorHtml('<script>alert(1)</script><p style="position:fixed;text-align:center" onclick="x">Title</p>' +
      '<img data-mce-src="javascript:x" src="https://example.test/image" onerror="x"><svg></svg>' +
      '<a href="javascript:x">Link</a><pre><code>&lt;test&gt;</code></pre><table><tr><td>12</td></tr></table>');
    expect(html).not.toMatch(/script|onclick|fixed|data-mce|svg|onerror/);
    expect(html).toContain('text-align: center');
    expect(html).toContain('<td>12</td>');
    expect(html).toContain('<code>&lt;test&gt;</code>');
    expect(html).toContain('src="https://example.test/image"');
  });
  it("never counts empty markup or invisible content as an answer", () => {
    for (const body of ["", "<p>&nbsp;</p>", "<p><br></p>", "<p>\u200b</p>", "<script>bad()</script>"]) {
      expect(richTextHasContent(body)).toBe(false);
    }
    expect(richTextHasContent('<img src="https://example.test/a.png">')).toBe(true);
  });
});
