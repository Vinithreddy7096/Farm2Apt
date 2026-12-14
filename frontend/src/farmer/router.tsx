import { createContext, useContext, useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

/**
 * Sub-pages inside one workspace, e.g. /workspaces/farmer/orders/12 or /workspaces/driver/pickups/4.
 * Each app sets its workspace base with RouteBaseProvider; links and navigation stay inside that workspace.
 */
export const BASE = "/workspaces/farmer";
const EVENT = "workspace:navigate";
const RouteBase = createContext(BASE);
export const RouteBaseProvider = RouteBase.Provider;

function current(base: string) {
  const path = window.location.pathname;
  return path === base || path.startsWith(base + "/") ? path.slice(base.length).replace(/^\/+|\/+$/g, "") : null;
}

/** The workspace the browser is in now, e.g. /workspaces/driver. */
function activeBase() {
  return /^\/workspaces\/[a-z-]+/.exec(window.location.pathname)?.[0] ?? BASE;
}

export function href(path: string, base = activeBase()) {
  return path ? `${base}/${path}` : base;
}

function navigate(target: string, replace: boolean) {
  if (target !== window.location.pathname + window.location.search) {
    if (replace) window.history.replaceState(null, "", target);
    else window.history.pushState(null, "", target);
  }
  window.dispatchEvent(new Event(EVENT));
  window.scrollTo({ top: 0 });
}

export function go(path: string, { replace = false } = {}) {
  navigate(href(path), replace);
}

/** The current route as path segments: [] for the app's home, ["orders", "12"] for an order. */
export function useRoute() {
  const base = useContext(RouteBase);
  const [path, setPath] = useState(() => current(base) ?? "");
  useEffect(() => {
    // A hidden workspace keeps its last route while another workspace is open.
    const update = () => { const next = current(base); if (next !== null) setPath(next); };
    window.addEventListener("popstate", update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(EVENT, update);
    };
  }, [base]);
  return path ? path.split("/") : [];
}

export function Link({ to, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  const base = useContext(RouteBase);
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    navigate(href(to, base), false);
  }
  return <a href={href(to, base)} onClick={follow} {...props} />;
}
