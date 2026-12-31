import { forwardRef, lazy, Suspense, useMemo, useSyncExternalStore } from "react";

const subscribe = callback => {
  addEventListener("popstate", callback);
  return () => removeEventListener("popstate", callback);
};
export const usePathname = () => useSyncExternalStore(subscribe, () => location.pathname);
export function useSearchParams() {
  const search = useSyncExternalStore(subscribe, () => location.search);
  return useMemo(() => new URLSearchParams(search), [search]);
}
function navigate(href, options, replace) {
  const url = new URL(href, location.href);
  if (url.origin !== location.origin || !/^\/revamp(?:\/|$)/.test(url.pathname)) return;
  history[replace ? "replaceState" : "pushState"](null,"",url);
  dispatchEvent(new PopStateEvent("popstate"));
  if (options?.scroll !== false) scrollTo(0,0);
}
const router = {
  push: (href,options) => navigate(href,options,false),
  replace: (href,options) => navigate(href,options,true),
  back: () => history.back(), refresh: () => location.reload(),
};
export function useRouter() { return router; }
export function redirect(href) { throw Object.assign(new Error("Redirect"), {href}); }
export function notFound() { throw new Error("Page not available on this QA site."); }
export const Link = forwardRef(function Link({href,prefetch,replace,scroll,onClick,...props},ref) {
  if (href === "/docs") href = "https://github.com/HappySonnyDev/CKBoost/tree/codex/ckboost-revamp/docs";
  return <a {...props} href={href} ref={ref} onClick={event => {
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
