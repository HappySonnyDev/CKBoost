// This small same-origin script runs before the first paint. Keep the public
// RPCs asynchronous and independent of the saved QA theme, even on admin URLs.
try {
  if (localStorage.getItem("ckboost-revamp-theme") === "light") {
    document.documentElement.dataset.qaInitialTheme = "light";
  }
} catch { /* Storage is optional. */ }

// The build supplies only public, read-only requests for this deployment.
// Each response is used once, by the matching discovery RPC. The normal
// reader still validates the data, handles pagination and checks the tip.
function preloadPublicPage(url, pages) {
  const path = location.pathname.replace(/\/$/, "");
  const requests = pages[path];
  if (location.origin !== "https://ckboost-revamp-qa.netlify.app" || !requests) return;
  const pending = new Map();
  const key = ({method, params}) => JSON.stringify([method, params]);
  const started = Date.now();
  let nextId = 0;
  function start(request) {
    const id = nextId++;
    const result = fetch(url, {
      method: "POST", headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id, method: request.method, params: request.params}),
      signal: AbortSignal.timeout(4000),
    }).then(response => response.ok ? response.json() : null)
      .then(data => data?.id === id && data.result != null ? data : null)
      .catch(() => null);
    pending.set(key(request), result);
    return result;
  }
  for (const request of requests) {
    const result = start(request);
    if (!request.checkLive) continue;
    // The policy cell can move. Only anticipate the exact live lookup for
    // the single current registry/code result, never a build-time outpoint.
    void result.then(data => {
      const rows = data?.result?.objects;
      if (rows?.length !== 1 || location.pathname.replace(/\/$/, "") !== path) return;
      const {tx_hash, index} = rows[0].out_point ?? {};
      if (!/^0x[0-9a-f]{64}$/.test(tx_hash) || !/^0x[0-9a-f]{1,8}$/.test(index)) return;
      start({method:"get_live_cell", params:[{index,tx_hash},true,null]});
    });
  }
  window.ckboostPublicRead = async payload => {
    if (location.pathname.replace(/\/$/, "") !== path || Date.now() - started > 6000) return null;
    const id = key(payload);
    const result = pending.get(id);
    pending.delete(id);
    const data = await result;
    return data ? {...data, id: payload.id} : null;
  };
  setTimeout(() => { delete window.ckboostPublicRead; }, 6000);
}
