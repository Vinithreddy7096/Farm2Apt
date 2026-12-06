import { useSyncExternalStore } from "react";

function observeConnection(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export default function useOnline() {
  return useSyncExternalStore(observeConnection, () => navigator.onLine);
}
