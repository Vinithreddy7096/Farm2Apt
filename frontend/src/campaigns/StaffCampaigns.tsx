import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest } from "../api/intake";
import { staffError, writeStaff } from "../api/procurement";
import { formatWindow, type DeliveryWindow } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { campaignLabel, formatIndiaTime, type Campaign } from "./campaign";

interface CampaignWindow extends Pick<DeliveryWindow, "id" | "starts_at" | "ends_at"> {
  apartment_id: number;
  apartment_name: string;
}

const path = "staff/campaigns/";

export default function StaffCampaigns({ heading: Heading }: { heading: "h1" | "h2" }) {
  const online = useOnline();
  const [campaigns, setCampaigns] = useState<Campaign[]>();
  const [windows, setWindows] = useState<CampaignWindow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [cancelId, setCancelId] = useState<number>();

  const refresh = useCallback(async () => {
    setError("");
    try {
      const [records, options] = await Promise.all([
        intakeRequest<{ campaigns: Campaign[] }>(path),
        intakeRequest<{ windows: CampaignWindow[] }>(path + "windows/"),
      ]);
      setCampaigns(records.campaigns);
      setWindows(options.windows);
    } catch (cause) {
      setError(staffError(cause));
    }
  }, []);

  useEffect(() => { if (online) void refresh(); }, [online, refresh]);

  async function operation(resource: string, data: object, message: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await writeStaff(resource, data);
      setNotice(message);
      setCancelId(undefined);
      void refresh();
      return true;
    } catch (cause) {
      setError(staffError(cause));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const window = windows.find(({ id }) => id === Number(data.get("window")));
    const cutoff = new Date(String(data.get("cutoff")) + "+05:30");
    if (!window || Number.isNaN(cutoff.valueOf())) {
      setError("Choose a delivery window and enter the order cutoff in India time.");
      return;
    }
    const created = await operation(path, {
      apartment_id: window.apartment_id, window_id: window.id,
      minimum_orders: Number(data.get("minimum")), capacity_orders: Number(data.get("capacity")),
      cutoff_at: cutoff.toISOString(),
    }, "Campaign draft created.");
    if (created) form.reset();
  }

  return (
    <section className="intake p5-workspace" aria-label="Campaign operations">
      <div className="p5-title">
        <Heading>Campaign operations</Heading>
        <button type="button" className="staff-outline" disabled={busy || !online} onClick={() => void refresh()}>Refresh campaigns</button>
      </div>
      {!online && <p role="status">You’re offline. Reconnect to update campaigns.</p>}
      {error && <p className="intake-error" role="alert">{error}</p>}
      {notice && <p className="intake-success" role="status">{notice}</p>}
      <div className="p5-split">
        <section className="intake-card">
          <h2>Create campaign</h2>
          <form onSubmit={(event) => void create(event)}>
            <label>Delivery window
              <select name="window" required defaultValue="" disabled={!windows.length || busy}>
                <option value="" disabled>Choose an approved apartment window</option>
                {windows.map((item) => <option key={item.id} value={item.id}>{item.apartment_name} · {formatWindow(item)}</option>)}
              </select>
            </label>
            {campaigns && !windows.length && <p>No approved apartment has a bookable delivery window.</p>}
            <div className="p5-form-pair">
              <label>Minimum orders<input name="minimum" type="number" min="1" step="1" required /></label>
              <label>Order capacity<input name="capacity" type="number" min="1" step="1" required /></label>
            </div>
            <label>Order cutoff (IST)<input name="cutoff" type="datetime-local" required /></label>
            <button type="submit" disabled={busy || !online || !windows.length}>Create campaign draft</button>
          </form>
        </section>
        <section aria-labelledby="campaign-list-title" className="intake-group">
          <h2 id="campaign-list-title">Campaigns</h2>
          {!campaigns && !error && online && <p role="status">Loading campaigns…</p>}
          {campaigns?.length === 0 && <p>No campaigns have been created.</p>}
          {campaigns?.map((campaign) => (
            <article className="intake-card p5-campaign" key={campaign.id}>
              <div className="p5-card-heading">
                <h3>{campaign.apartment_name} · Campaign #{campaign.id}</h3>
                <span className="intake-status">{campaignLabel[campaign.state]}</span>
              </div>
              <dl className="p5-totals">
                <div><dt>Paid orders toward minimum</dt><dd>{campaign.captured_orders} of {campaign.minimum_orders}</dd></div>
                <div><dt>Reserved places</dt><dd>{campaign.active_commitments} of {campaign.capacity_orders}</dd></div>
                <div><dt>Order cutoff</dt><dd>{formatIndiaTime(campaign.cutoff_at)}</dd></div>
                {campaign.closed_at && <div><dt>Closed</dt><dd>{formatIndiaTime(campaign.closed_at)}</dd></div>}
              </dl>
              <div className="intake-actions">
                {campaign.state === "draft" && (
                  <button type="button" disabled={busy || !online} onClick={() => void operation(path + campaign.id + "/open/", {}, "Campaign opened.")}>
                    Open campaign
                  </button>
                )}
                {campaign.state === "open" && Date.parse(campaign.cutoff_at) <= Date.now() && (
                  <button type="button" disabled={busy || !online} onClick={() => void operation(path + campaign.id + "/close/", {}, "Campaign result recorded.")}>
                    Record cutoff
                  </button>
                )}
                {(campaign.state === "draft" || campaign.state === "open" || campaign.state === "qualified") && cancelId !== campaign.id && (
                  <button type="button" className="staff-outline" disabled={busy || !online} onClick={() => setCancelId(campaign.id)}>Cancel campaign</button>
                )}
              </div>
              {cancelId === campaign.id && (
                <form onSubmit={(event) => {
                  event.preventDefault();
                  const reason = String(new FormData(event.currentTarget).get("reason")).trim();
                  if (reason) void operation(path + campaign.id + "/cancel/", { reason }, "Campaign cancelled.");
                }}>
                  {campaign.state === "qualified" && (
                    <p>Cancelling refunds every paid order and releases its stock. It is refused once any order has dispatched.</p>
                  )}
                  <label>Cancellation reason<input name="reason" required maxLength={500} /></label>
                  <div className="intake-actions">
                    <button type="submit" disabled={busy || !online}>Confirm cancellation</button>
                    <button type="button" className="staff-outline" disabled={busy} onClick={() => setCancelId(undefined)}>Keep campaign</button>
                  </div>
                </form>
              )}
            </article>
          ))}
        </section>
      </div>
    </section>
  );
}
