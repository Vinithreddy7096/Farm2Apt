import { useCallback, useEffect, useRef, useState } from "react";
import {
  getInbox, getInboxPreference, getInboxSummary, InboxError, markInboxRead, markNoticeRead, putInboxPreference,
  type InboxFilter, type InboxPage, type Notice,
} from "../api/inbox";
import type { Identity } from "../api/session";
import useOnline from "../checkout/useOnline";
import "./inbox.css";

const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export default function NotificationCenter({ identity, onOpenWorkspace }: {
  identity: Identity;
  onOpenWorkspace: (role: string) => void;
}) {
  const online = useOnline();
  const [availability, setAvailability] = useState<"checking" | "ready" | "disabled" | "expired">("checking");
  const [count, setCount] = useState<number>();
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [page, setPage] = useState<InboxPage>();
  const [routine, setRoutine] = useState<boolean>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const lifetime = useRef<AbortController | null>(null);
  const summaryRequest = useRef<AbortController | null>(null);
  const pending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      summaryRequest.current?.abort();
    };
  }, []);

  const handleError = useCallback((error: unknown) => {
    if (error instanceof InboxError && error.status === 403) {
      setAvailability("expired");
      setPage(undefined);
      setCount(undefined);
      setRoutine(undefined);
      setMessage("Your session expired. Sign in again to see notifications.");
    } else {
      setMessage("Could not load notifications. Try again.");
      if (!dialog.current?.open) setCount(undefined);
    }
  }, []);

  const refreshCount = useCallback(async () => {
    if (!online || document.hidden || summaryRequest.current || !lifetime.current || pending.current) return;
    const request = new AbortController();
    summaryRequest.current = request;
    try {
      const summary = await getInboxSummary(request.signal);
      if (request.signal.aborted) return;
      setCount(summary.unread_count);
      setAvailability("ready");
    } catch (error) {
      if (request.signal.aborted) return;
      if (error instanceof InboxError && error.status === 404) {
        dialog.current?.close();
        setPage(undefined);
        setCount(undefined);
        setAvailability("disabled");
      } else handleError(error);
    } finally {
      if (summaryRequest.current === request) summaryRequest.current = null;
    }
  }, [online, handleError]);

  const polling = online && availability !== "disabled" && availability !== "expired";
  useEffect(() => {
    if (!polling) return;
    void refreshCount();
    const timer = window.setInterval(() => void refreshCount(), 60_000);
    const refresh = () => void refreshCount();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [polling, refreshCount]);

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !online || pending.current) return;
    pending.current = true;
    summaryRequest.current?.abort();
    setBusy(true);
    setMessage("");
    try {
      await action(signal);
    } catch (error) {
      if (!signal.aborted) handleError(error);
    } finally {
      pending.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  async function fetchPage(signal: AbortSignal, selected: InboxFilter, before: number | null = null) {
    const result = await getInbox(selected, before, signal);
    if (signal.aborted) return;
    setCount(result.unread_count);
    setAvailability("ready");
    setPage((current) => before !== null && current ? {
      ...result, snapshot_id: current.snapshot_id,
      items: [...current.items, ...result.items.filter((item) => !current.items.some((old) => old.id === item.id))],
    } : result);
  }

  function open() {
    if (availability === "expired") return;
    if (!dialog.current?.open) dialog.current?.showModal();
    if (online) void run(async (signal) => {
      await fetchPage(signal, filter);
      const preference = await getInboxPreference(signal);
      if (!signal.aborted) setRoutine(preference.routine_enabled);
    });
  }

  function setRead(notice: Notice, navigate: boolean) {
    if (navigate && !identity.roles.includes(notice.workspace)) return;
    void run(async (signal) => {
      await markNoticeRead(notice.id, signal);
      if (signal.aborted) return;
      if (navigate) {
        onOpenWorkspace(notice.workspace);
        dialog.current?.close();
      }
      await fetchPage(signal, filter);
    });
  }

  if (availability === "disabled" || (availability === "checking" && !message)) return null;
  return (
    <>
      <button ref={trigger} className="inbox-trigger" type="button" aria-haspopup="dialog"
        aria-label={count === undefined ? "Notifications" : `Notifications, ${count} unread`}
        onClick={open} disabled={availability === "expired"}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-9 12a3 3 0 0 0 6 0" />
        </svg>
        {count !== undefined && count > 0 && <span aria-hidden="true" className="inbox-badge">{count > 99 ? "99+" : count}</span>}
      </button>
      {availability === "expired" && <span role="status">Sign in again to see notifications.</span>}
      <dialog className="inbox-panel" ref={dialog} aria-labelledby="inbox-title" onClose={() => trigger.current?.focus()}>
        <div className="inbox-heading">
          <h2 id="inbox-title">Notifications</h2>
          <button type="button" autoFocus onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <div className="inbox-actions">
          <div aria-label="Notification filter" role="group">
            {(["all", "unread"] as const).map((selected) =>
              <button key={selected} type="button" aria-pressed={filter === selected} disabled={busy || !online}
                onClick={() => {
                  if (selected === filter) return;
                  setFilter(selected);
                  setPage(undefined);
                  void run((signal) => fetchPage(signal, selected));
                }}>{selected === "all" ? "All" : "Unread"}</button>)}
          </div>
          <button type="button" disabled={busy || !online || !page?.snapshot_id || !count} onClick={() => {
            if (page?.snapshot_id == null) return;
            const throughId = page.snapshot_id;
            void run(async (signal) => {
              await markInboxRead(throughId, filter, signal);
              if (!signal.aborted) await fetchPage(signal, filter);
            });
          }}>Mark all as read</button>
          {routine !== undefined && <label>
            <input type="checkbox" checked={routine} disabled={busy || !online} onChange={(event) => {
              const enabled = event.currentTarget.checked;
              void run(async (signal) => {
                const preference = await putInboxPreference(enabled, signal);
                if (!signal.aborted) setRoutine(preference.routine_enabled);
              });
            }} /> Routine updates
          </label>}
        </div>
        {!online && <p role="status">Offline. Notifications may be out of date.</p>}
        {message && <div role="status">{message} {availability !== "expired" &&
          <button type="button" disabled={busy || !online} onClick={open}>Retry</button>}</div>}
        {busy && <p role="status">Updating notifications...</p>}
        {!busy && !message && page?.items.length === 0 && <p>{filter === "unread" ? "You're all caught up." : "No notifications yet."}</p>}
        <ul className="inbox-list">
          {page?.items.map((notice) => <li key={notice.id}>
            <div className="inbox-heading">
              <strong>{notice.title}</strong>
              {!notice.read_at && <span className="inbox-unread">Unread</span>}
            </div>
            <p>{notice.message}</p>
            <small>{notice.workspace.replaceAll("_", " ")} · <time dateTime={notice.created_at}>{date.format(new Date(notice.created_at))}</time></small>
            <div className="inbox-actions">
              {!notice.read_at && <button type="button" disabled={busy || !online} onClick={() => setRead(notice, false)}>Mark as read</button>}
              <button type="button" disabled={busy || !online || !identity.roles.includes(notice.workspace)}
                onClick={() => setRead(notice, true)}>Open workspace</button>
            </div>
          </li>)}
        </ul>
        {page?.next_before_id != null && <button type="button" disabled={busy || !online}
          onClick={() => void run((signal) => fetchPage(signal, filter, page.next_before_id))}>Load more</button>}
      </dialog>
    </>
  );
}
