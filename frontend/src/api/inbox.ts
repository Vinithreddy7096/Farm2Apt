import { csrfToken } from "./session";

export type InboxFilter = "all" | "unread";
export interface Notice {
  id: number;
  workspace: string;
  event: string;
  category: "operational" | "routine";
  title: string;
  message: string;
  target_kind: string;
  target_id: number;
  created_at: string;
  read_at: string | null;
}
export interface InboxPage {
  items: Notice[];
  next_before_id: number | null;
  snapshot_id: number | null;
  unread_count: number;
}

export class InboxError extends Error {
  constructor(public status: number) { super("Inbox request failed"); }
}

async function request<T>(path: string, signal: AbortSignal, method?: "POST" | "PUT", body?: object) {
  const headers = method ? { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() } : undefined;
  const response = await fetch("/api/v1/notifications/inbox/" + path, {
    cache: "no-store", signal, method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new InboxError(response.status);
  return await response.json() as T;
}

export function getInbox(filter: InboxFilter, before: number | null, signal: AbortSignal) {
  const query = new URLSearchParams({ filter });
  if (before !== null) query.set("before_id", String(before));
  return request<InboxPage>("?" + query, signal);
}
export const getInboxSummary = (signal: AbortSignal) => request<{ unread_count: number }>("summary/", signal);
export const markNoticeRead = (id: number, signal: AbortSignal) =>
  request<{ id: number; read_at: string }>(`${id}/read/`, signal, "POST", {});
export const markInboxRead = (throughId: number, filter: InboxFilter, signal: AbortSignal) =>
  request<{ updated: number; unread_count: number }>("read-all/", signal, "POST", { through_id: throughId, filter });
export const getInboxPreference = (signal: AbortSignal) => request<{ routine_enabled: boolean }>("preferences/", signal);
export const putInboxPreference = (routineEnabled: boolean, signal: AbortSignal) =>
  request<{ routine_enabled: boolean }>("preferences/", signal, "PUT", { routine_enabled: routineEnabled });
