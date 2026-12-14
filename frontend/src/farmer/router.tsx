import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent } from "react";

/** Farmer pages live under the farmer workspace path, e.g. /workspaces/farmer/orders/12. */
export const BASE = "/workspaces/farmer";
const EVENT = "farmer:navigate";

function current() {
  const path = window.location.pathname;
  return path.startsWith(BASE) ? path.slice(BASE.length).replace(/^\/+|\/+$/g, "") : "";
}

export function href(path: string) {
  return path ? `${BASE}/${path}` : BASE;
}

export function go(path: string, { replace = false } = {}) {
  const target = href(path);
  if (target !== window.location.pathname) {
    if (replace) window.history.replaceState(null, "", target);
    else window.history.pushState(null, "", target);
  }
  window.dispatchEvent(new Event(EVENT));
  window.scrollTo({ top: 0 });
}

/** The current farmer route as path segments: [] for the dashboard, ["orders", "12"] for an order. */
export function useRoute() {
  const [path, setPath] = useState(current);
  useEffect(() => {
    const update = () => setPath(current());
    window.addEventListener("popstate", update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return path ? path.split("/") : [];
}

export function Link({ to, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    go(to);
  }
  return <a href={href(to)} onClick={follow} {...props} />;
}
