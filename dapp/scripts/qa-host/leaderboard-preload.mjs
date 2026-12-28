// The build supplies only public, read-only requests for this deployment.
// Each response is used once, by the matching discovery RPC. The normal
// reader still validates the data, handles pagination and checks the tip.
export function preloadLeaderboard(url, requests) {
  if (location.origin !== "https://ckboost-revamp-qa.netlify.app" ||
      location.pathname !== "/revamp/leaderboard") return;
  const pending = new Map();
  const key = ({method, params}) => JSON.stringify([method, params]);
  const started = Date.now();
  for (const [id, request] of requests.entries()) {
    const result = fetch(url, {
      method: "POST", headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id, ...request}),
      signal: AbortSignal.timeout(4000),
    }).then(response => response.ok ? response.json() : null)
      .then(data => data?.id === id && data.result != null ? data : null)
      .catch(() => null);
    pending.set(key(request), result);
  }
  window.ckboostLeaderboardRead = async payload => {
    if (location.pathname !== "/revamp/leaderboard" || Date.now() - started > 6000) return null;
    const id = key(payload);
    const result = pending.get(id);
    pending.delete(id);
    const data = await result;
    return data ? {...data, id: payload.id} : null;
  };
  setTimeout(() => { delete window.ckboostLeaderboardRead; }, 6000);
}
