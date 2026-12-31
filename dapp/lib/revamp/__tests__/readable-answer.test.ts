import { readableAnswer, reviewAnswers } from "../readable-answer";

describe("readable submission text", () => {
  it.each([
    ["<p>Completed <strong>all</strong> steps</p>", "Completed all steps"],
    ["https://example.test/receipt?a=1&b=2", "https://example.test/receipt?a=1&b=2"],
    ["First line\n@ckb", "First line\n@ckb"],
    ['{"name":"proof.pdf","url":"https://example.test/file"}', "proof.pdf (https://example.test/file)"],
  ])("keeps legacy direct answer %s visible in the first field after more prompts are added", (answer, readable) => {
    const quest = {sub_tasks:[{title:"Proof"}, {title:"Additional notes"}]};
    const entries = reviewAnswers(quest, answer);
    expect(entries[0]).toMatchObject({title:"Proof", response:answer});
    expect(entries[1]).toMatchObject({title:"Additional notes", response:""});
    expect(readableAnswer(entries[0].response)).toBe(readable);
  });
  it("keeps empty fields and extra responses without adopting participant-supplied prompts", () => {
    const quest = {sub_tasks:[{title:"Proof"}, {title:"Notes"}]};
    const content = JSON.stringify({format:"json", version:"1.0", timestamp:1, subtasks:[
      {title:"Other title", response:""}, {title:"Untrusted", response:"Notes here"}, {title:"Another", response:"Extra"},
    ]});
    expect(reviewAnswers(quest, content).map(({title,response}) => [title,response])).toEqual([
      ["Proof",""], ["Notes","Notes here"], ["Additional response","Extra"],
    ]);
  });
  it.each(["nevent1unresolved", " ", '{"format":"json","version":"1.0","timestamp":1,"subtasks":[]}'])(
    "does not substitute metadata or unresolved references for missing responses in %s", content => {
      expect(reviewAnswers({sub_tasks:[{},{}]}, content).map(entry => entry.response)).toEqual(["",""]);
    }
  );
  it("keeps literal plain text and code examples intact", () => {
    for (const value of ["A < B &amp; C", "@ckb_demo", "**plain**", "```\n<p>literal</p>\n```", "https://example.test/?x=1&y=2"]) {
      expect(readableAnswer(value)).toBe(value);
    }
  });

  it("keeps ordered list numbers, nested bullets, table columns and code indentation", () => {
    const html = '<h3>Results</h3><ol start="4"><li>Send<ul><li>Alice</li><li>Bob</li></ul></li><li value="8">Verify</li></ol>' +
      '<table><tr><th>User</th><th>Status</th></tr><tr><td>Alice</td><td>Sent</td></tr></table>' +
      '<pre><code>if (a &lt; b) {\n  log(&quot;&lt;p&gt;&quot;);\n}</code></pre>';
    const text = readableAnswer(html);
    expect(text).toContain("4. Send\n  • Alice\n  • Bob\n8. Verify");
    expect(text).toContain("User | Status\nAlice | Sent");
    expect(text).toContain('if (a < b) {\n  log("<p>");\n}');
  });

  it("removes active content, hidden text and unsafe links but preserves readable labels", () => {
    const html = '<p><script>hidden</script><span hidden>hidden</span><style>hidden</style><a href="javascript:evil()">Label</a> <a href="https://example.test">https://example.test</a></p>' +
      '<p><img alt="Receipt" src="https://example.test/image.png"><img src="data:image/png;base64,AABB"></p>';
    const text = readableAnswer(html);
    expect(text).toContain("Label https://example.test\n");
    expect(text).toContain("[Image: Receipt] (https://example.test/image.png)");
    expect(text).not.toMatch(/hidden|javascript|base64|AABB/);
  });

  it("uses safe URLs and labels for file metadata without embedding file bytes", () => {
    expect(readableAnswer(JSON.stringify({name:"proof.txt", url:"https://example.test/proof"}))).toBe("proof.txt (https://example.test/proof)");
    expect(readableAnswer(JSON.stringify({name:"proof.txt", format:"ckboost-file", data_url:"data:text/plain;base64,YWJj"}))).toBe("[File: proof.txt]");
  });
});
