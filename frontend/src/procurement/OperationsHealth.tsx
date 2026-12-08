import { useEffect, useState } from "react";

interface Snapshot {
  broker_reachable: boolean;
  checkout_paused: boolean;
  worker_ages_seconds: Record<string, number | null>;
  backlogs: Record<string, { count: number; oldest_age_seconds: number | null }>;
  alerts: string[];
}

const labels: Record<string, string> = {
  broker_unavailable: "Broker unavailable", worker_stale: "Worker heartbeat stale",
  overdue_cutoffs: "Overdue cutoffs", unreconciled_captures: "Unreconciled captures",
  payment_events_in_exception: "Payment event exceptions",
  pending_refunds: "Pending refunds", refunds_in_exception: "Refund exceptions",
  stuck_fulfillment: "Stuck fulfillment", pending_notifications: "Due notifications",
  failed_notifications: "Failed notifications", campaign_cutoffs: "Campaign cutoffs",
  payment_reconciliation: "Payment reconciliation", notification_outbox: "Notification outbox",
};

export default function OperationsHealth({ heading: Heading }: { heading: "h1" | "h2" }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [load, setLoad] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await fetch("/api/v1/staff/operations-health/", {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok && response.status !== 503) throw new Error("Health check failed");
        const data = await response.json() as Snapshot;
        if (!Array.isArray(data.alerts)) throw new Error("Health check unavailable");
        if (!controller.signal.aborted) setSnapshot(data);
      } catch {
        if (!controller.signal.aborted) setError("Could not check operations health.");
      }
    }
    void refresh();
    return () => controller.abort();
  }, [load]);

  return (
    <section className="intake">
      <Heading>Operations health</Heading>
      <button type="button" onClick={() => { setSnapshot(undefined); setError(""); setLoad((value) => value + 1); }}>Refresh health</button>
      {error && <p role="alert">{error}</p>}
      {!snapshot && !error && <p role="status">Checking operations health…</p>}
      {snapshot && <>
        <p>{snapshot.checkout_paused ? "Checkout paused" : "Checkout pause off"}</p>
        <p>Broker {snapshot.broker_reachable ? "reachable" : "unavailable"}</p>
        {snapshot.alerts.length > 0 && <p className="p5-warning">{snapshot.alerts.map((alert) => labels[alert] ?? alert).join(" · ")}</p>}
        <div className="p5-cards">
          <article className="p5-card"><h3>Worker task completion</h3><dl className="p5-totals">
            {Object.entries(snapshot.worker_ages_seconds).map(([task, seconds]) => (
              <div key={task}><dt>{labels[task] ?? task}</dt><dd>{seconds === null ? "No heartbeat" : seconds + "s ago"}</dd></div>
            ))}
          </dl></article>
          <article className="p5-card"><h3>Backlogs</h3><dl className="p5-totals">
            {Object.entries(snapshot.backlogs).map(([name, signal]) => (
              <div key={name}><dt>{labels[name] ?? name}</dt><dd>
                {signal.count}{signal.oldest_age_seconds !== null && " · Oldest " + signal.oldest_age_seconds + "s"}
              </dd></div>
            ))}
          </dl></article>
        </div>
      </>}
    </section>
  );
}
