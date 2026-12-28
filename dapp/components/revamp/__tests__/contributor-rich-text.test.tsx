import { render,screen } from "@testing-library/react";
import { ContributorRichText } from "../contributor-rich-text";

describe("campaign rich text",()=>{
  it("reflects editor indents and alignment without copying unrelated styles",()=>{
    const {container}=render(<ContributorRichText content={'<h2 style="text-align:right;padding-left:40px;position:fixed">Steps</h2><p style="padding-left:12vw">One</p>'}/>);
    expect(container.querySelector("h2")).toHaveStyle({textAlign:"right",paddingLeft:"40px"});
    expect(container.querySelector("h2")?.style.position).toBe("");
    expect(container.querySelector("p")?.style.paddingLeft).toBe("");
  });
  it("links a standalone public URL but keeps code, unsafe URLs and literal answers untouched",()=>{
    const {container}=render(<ContributorRichText htmlOnly content={'<u>**literal**</u><p>https://example.test/a</p><p>https://admin:pw@example.test/a</p><code>https://example.test/b</code>'}/>);
    expect(screen.getByRole("link")).toHaveAttribute("href","https://example.test/a");
    expect(container.querySelector("strong")).toBeNull();
    expect(container.querySelector("u")).toHaveTextContent("**literal**");
  });
  it("can preview public proposal formatting without loading third-party images",()=>{
    const content = "**proof** ![evidence](https://example.test/qa.png)";
    const {container,rerender}=render(<ContributorRichText content={content} imagesAsLinks/>);
    expect(container.querySelector("strong")?.textContent).toBe("proof");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link",{name:"evidence"}).getAttribute("href")).toBe("https://example.test/qa.png");
    rerender(<ContributorRichText content={content}/>);
    expect(container.querySelector("img")?.getAttribute("alt")).toBe("evidence");
  });
  it("only maps the four paragraph alignments and never copies arbitrary attributes",()=>{
    const {container}=render(<ContributorRichText content={'<p align="right" onclick="evil()" style="position:fixed">Test</p><p align="left;position:fixed">Bad</p><div align="center">Other</div>'}/>);
    expect(container.querySelector("p")?.getAttribute("style")).toBe("text-align: right;");
    expect(container.querySelectorAll("[style]")).toHaveLength(1);
    expect(container.querySelector("[align],[onclick]")).toBeNull();
  });
  it("sanitizes Markdown links inside aligned paragraphs and leaves fenced examples untouched",()=>{
    const {container}=render(<ContributorRichText content={'<p align="center">*Hello* [good](https://example.com) [bad](javascript:alert(1)) <img src="data:image/svg+xml,evil" onerror="evil()"></p>\n**Next**\n\n```\n<p align="left">**literal**</p>\n```'}/>);
    expect(container.querySelector("p em")).toHaveTextContent("Hello");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link",{name:"good"})).toHaveAttribute("rel","noopener noreferrer");
    expect(container.querySelector("img,[onerror]")).toBeNull();
    expect(container.querySelector("strong")).toHaveTextContent("Next");
    expect(container.querySelector("pre code")).toHaveTextContent('<p align="left">**literal**</p>');
  });
  it("preserves readable headings, paragraphs and links while removing scripts and event attributes",()=>{
    const {container}=render(<ContributorRichText content={'<h2>Instructions</h2><p onclick="evil()">Read <a href="https://example.com" style="position:fixed" onmouseover="evil()">the guide</a>.</p><script>evil()</script><iframe src="https://example.com"></iframe><!--ckboost-campaign-settings:v1:hidden-->'}/>);
    expect(screen.getByRole("heading",{name:"Instructions"})).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("rel","noopener noreferrer");
    expect(container.querySelector("script,iframe,[onclick],[onmouseover],[style]")).toBeNull();
    expect(container.textContent).not.toContain("settings");
    expect(container.textContent).not.toContain("evil");
  });
  it("discards unsafe links, inline SVG and non-HTTP image sources",()=>{
    const {container}=render(<ContributorRichText content={'<a href="javascript:alert(1)">bad URL</a><img src="data:image/svg+xml,evil"><svg><script>evil()</script></svg><img src="https://example.com/proof.png" onerror="evil()" alt="Proof">'}/>);
    expect(container.querySelector("a,svg,script,[onerror]")).toBeNull();
    expect(screen.getByRole("img",{name:"Proof"})).toHaveAttribute("src","https://example.com/proof.png");
  });
  it("renders Markdown mixed with malicious raw HTML through the same safe allowlist",()=>{
    const {container}=render(<ContributorRichText content={'## Campaign guide\n\n**Required evidence**\n\n- First step\n- [Open guide](https://example.com/guide)\n\n<script>alert(1)</script>\n\n<img src="data:image/svg+xml,evil" onerror="evil()">\n\n[Unsafe link](javascript:alert(1))'}/>);
    expect(screen.getByRole("heading",{name:"Campaign guide"})).toBeInTheDocument();
    expect(container.querySelector("strong")).toHaveTextContent("Required evidence");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("link",{name:"Open guide"})).toHaveAttribute("rel","noopener noreferrer");
    expect(container.querySelector("script,img,[onerror],a[href^='javascript:']")).toBeNull();
    expect(container.textContent).not.toContain("alert(1)");
  });
});
