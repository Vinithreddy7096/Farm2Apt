import { useCallback, useEffect, useState } from "react";
import { message, request } from "./api";

/** A tiny shared cache so the farmer pages read the same lists and refresh together after a change. */
interface Entry { data?: unknown; error: string; loading?: Promise<void> }
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function load(path: string) {
  const entry = entries.get(path) ?? { error: "" };
  entries.set(path, entry);
  entry.loading ??= request<unknown>(path).then((data) => {
    entries.set(path, { data, error: "" });
  }).catch((cause) => {
    entries.set(path, { data: entry.data, error: message(cause) });
  }).finally(notify);
  return entry.loading;
}

export function reload(...paths: string[]) {
  return Promise.all(paths.map((path) => {
    const entry = entries.get(path);
    if (entry) entry.loading = undefined;
    return load(path);
  }));
}

export function store<T>(path: string, data: T) {
  entries.set(path, { data, error: "" });
  notify();
}

export function clearStore() {
  entries.clear();
}

export function useResource<T>(path: string | null) {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion((version) => version + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  useEffect(() => {
    if (path && !entries.get(path)?.data) void load(path);
  }, [path]);
  const entry = path ? entries.get(path) : undefined;
  const retry = useCallback(() => (path ? reload(path) : Promise.resolve([])), [path]);
  return { data: entry?.data as T | undefined, error: entry?.error ?? "", retry };
}

export const paths = {
  application: "supplier/application/",
  offers: "supplier/offers/",
  orders: "supplier/purchase-orders/",
  settlements: "supplier/settlements/",
  farms: "supplier/farms/",
  documents: "supplier/documents/",
  accounts: "supplier/payout-accounts/",
  tickets: "supplier/tickets/",
};
