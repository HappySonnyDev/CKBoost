import { forwardRef, lazy, Suspense, useMemo, useSyncExternalStore } from "react";

// GitHub Pages serves a single entry point. Query-based links also work on
// reload, when shared, and in a new tab without a server-side rewrite.
const subscribe = callback => {
  addEventListener("popstate", callback);
  return () => removeEventListener("popstate", callback);
};
const useSearch = () => useSyncExternalStore(subscribe, () => location.search);
export function useSearchParams() {
  const search = useSearch();
  return useMemo(() => new URLSearchParams(search), [search]);
}
export function usePathname() {
  return useSearchParams().get("page") || "/revamp";
}
export function pageUrl(href) {
  if (href === "/docs") return "https://github.com/HappySonnyDev/CKBoost/tree/codex/ckboost-revamp/docs";
  if (!href.startsWith("/revamp")) return href;
  const { pathname, searchParams, hash } = new URL(href, location.origin);
  const url = new URL(location.pathname, location.origin);
  if (pathname !== "/revamp") url.searchParams.set("page", pathname);
  for (const [k,v] of searchParams) if (k !== "page") url.searchParams.append(k,v);
  url.hash = hash;
  return url.href;
}
function navigate(href, options, replace) {
  const target = pageUrl(href);
  if (new URL(target, location.href).origin !== location.origin) return;
  history[replace ? "replaceState" : "pushState"](null,"",target);
  dispatchEvent(new PopStateEvent("popstate"));
  if (options?.scroll !== false) scrollTo(0,0);
}
const router = {
  push: (href,options) => navigate(href,options,false),
  replace: (href,options) => navigate(href,options,true),
  back: () => history.back(), refresh: () => location.reload(),
};
export function useRouter() { return router; }
export const Link = forwardRef(function Link({href,prefetch,replace,scroll,onClick,...props},ref) {
  return <a {...props} href={pageUrl(href)} ref={ref} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.altKey ||
        event.shiftKey || props.target || !href.startsWith("/revamp")) return;
    event.preventDefault();
    navigate(href,{scroll},replace);
  }}/>;
});
export function dynamic(load, options) {
  const Component = lazy(async () => {
    const module = await load();
    return { default: module.default || module };
  });
  const Loading = options?.loading;
  return props => <Suspense fallback={Loading ? <Loading/> : null}><Component {...props}/></Suspense>;
}
