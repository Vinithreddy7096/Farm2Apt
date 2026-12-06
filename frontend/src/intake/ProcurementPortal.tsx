import { useEffect, useState, type FormEvent } from "react";
import { intakeMessage, intakeRequest, type OfferState, type StaffOffer, type StaffSupplier, type SupplierProfile, type SupplierStatus } from "../api/intake";
import { OfferSummary, Status, statusLabels } from "./presentation";

type ProfileAction = "approve" | "suspend";
type ReviewState = Exclude<OfferState, "submitted">;
const supplierStatuses: SupplierStatus[] = ["pending", "approved", "suspended"];
const offerStates: OfferState[] = ["submitted", "reviewed", "declined"];

export default function ProcurementPortal({ heading }: { heading: "h1" | "h2" }) {
  const Heading = heading;
  const [suppliers, setSuppliers] = useState<StaffSupplier[]>();
  const [offers, setOffers] = useState<StaffOffer[]>();
  const [supplierStatus, setSupplierStatus] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [offerState, setOfferState] = useState("");
  const [profileAction, setProfileAction] = useState<{ id: number; action: ProfileAction }>();
  const [openOffer, setOpenOffer] = useState<number>();
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLoadError("");
    try {
      const [profiles, queue] = await Promise.all([
        intakeRequest<StaffSupplier[]>("staff/supplier-profiles/"),
        intakeRequest<StaffOffer[]>("staff/supply-offers/"),
      ]);
      setSuppliers(profiles);
      setOffers(queue);
    } catch (error) {
      setLoadError(intakeMessage(error));
    }
  }

  useEffect(() => { void refresh(); }, []);

  async function mutate(action: () => Promise<void>) {
    setBusy(true);
    setActionError("");
    setStatus("");
    try {
      await action();
    } catch (error) {
      setActionError(intakeMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>, id: number, action: ProfileAction) {
    event.preventDefault();
    const reason = new FormData(event.currentTarget).get("reason");
    await mutate(async () => {
      const changed = await intakeRequest<SupplierProfile>(`staff/supplier-profiles/${id}/${action}/`, {
        method: "POST", body: { reason },
      });
      setSuppliers((previous) => previous?.map((profile) => profile.id === id ? { ...profile, ...changed } : profile));
      setProfileAction(undefined);
      setStatus(changed.status === "approved" ? "Supplier approved." : "Supplier suspended.");
    });
  }

  async function review(event: FormEvent<HTMLFormElement>, id: number) {
    event.preventDefault();
    const reason = new FormData(event.currentTarget).get("reason");
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const state: ReviewState = submitter instanceof HTMLButtonElement && submitter.value === "declined"
      ? "declined" : "reviewed";
    await mutate(async () => {
      const updated = await intakeRequest<StaffOffer>(`staff/supply-offers/${id}/review/`, {
        method: "POST", body: { state, reason },
      });
      setOffers((previous) => previous?.map((offer) => offer.id === id ? updated : offer));
      setStatus(state === "reviewed" ? "Offer reviewed." : "Offer declined.");
    });
  }

  const shownSuppliers = suppliers?.filter((profile) => !supplierStatus || profile.status === supplierStatus);
  const shownOffers = offers?.filter((offer) =>
    (!supplierFilter || String(offer.supplier_id) === supplierFilter) && (!offerState || offer.state === offerState),
  );

  return (
    <section className="intake intake-procurement">
      <Heading>Supplier approvals</Heading>
      {loadError && <div className="intake-error"><p role="alert">{loadError}</p><button type="button" onClick={refresh}>Retry</button></div>}
      {actionError && <div className="intake-error"><p role="alert">{actionError}</p><button type="button" onClick={refresh}>Refresh queue</button></div>}
      <p role="status" className={status ? "intake-success" : undefined}>{status}</p>
      {!suppliers && !loadError && <p role="status">Loading procurement queue…</p>}
      {suppliers && (
        <div className="intake-columns">
          <section className="intake-card intake-group" aria-label="Supplier profiles">
            <h2>Supplier profiles</h2>
            <label>Supplier status
              <select value={supplierStatus} onChange={(event) => setSupplierStatus(event.target.value)}>
                <option value="">All statuses</option>
                {supplierStatuses.map((value) => <option key={value} value={value}>{statusLabels[value]}</option>)}
              </select>
            </label>
            {shownSuppliers?.length === 0 && <p className="intake-muted">No suppliers match this filter.</p>}
            {shownSuppliers?.map((profile) => {
              const action = profile.status === "approved" ? "suspend" : "approve";
              const current = profileAction?.id === profile.id && profileAction.action === action;
              return (
                <article className="intake-card intake-row" key={profile.id} aria-label={profile.username}>
                  <div className="intake-heading"><h3>{profile.username}</h3><Status status={profile.status} /></div>
                  {current ? (
                    <form onSubmit={(event) => void saveProfile(event, profile.id, action)}>
                      <label>{action === "approve" ? "Approval reason" : "Suspension reason"}
                        <textarea name="reason" required maxLength={500} rows={2} disabled={busy} />
                      </label>
                      <div className="intake-actions">
                        <button type="submit" className={action === "suspend" ? "intake-danger" : undefined} disabled={busy}>
                          {action === "approve" ? "Confirm approval" : "Confirm suspension"}
                        </button>
                        <button type="button" className="intake-outline" disabled={busy} onClick={() => setProfileAction(undefined)}>Cancel</button>
                      </div>
                    </form>
                  ) : (
                    <button type="button" className={action === "suspend" ? "intake-danger" : "intake-outline"} disabled={busy} onClick={() => setProfileAction({ id: profile.id, action })}>
                      {action === "approve" ? "Approve" : "Suspend"}
                    </button>
                  )}
                </article>
              );
            })}
          </section>
          <section className="intake-card intake-group" aria-label="Supply offers">
            <h2>Supply offers</h2>
            <div className="intake-field-pair">
              <label>Supplier
                <select value={supplierFilter} onChange={(event) => setSupplierFilter(event.target.value)}>
                  <option value="">All suppliers</option>
                  {suppliers.map((profile) => <option key={profile.id} value={profile.id}>{profile.username}</option>)}
                </select>
              </label>
              <label>Offer status
                <select value={offerState} onChange={(event) => setOfferState(event.target.value)}>
                  <option value="">All statuses</option>
                  {offerStates.map((state) => <option key={state} value={state}>{statusLabels[state]}</option>)}
                </select>
              </label>
            </div>
            {shownOffers?.length === 0 && <p className="intake-muted">No offers match these filters.</p>}
            {shownOffers?.map((offer) => (
              <article className="intake-card intake-row" key={offer.id} aria-label={offer.product}>
                <div className="intake-heading"><h3>{offer.product}</h3><Status status={offer.state} /></div>
                <p className="intake-muted">{offer.supplier_username}</p>
                <OfferSummary offer={offer} />
                <button type="button" className="intake-outline" aria-expanded={openOffer === offer.id}
                  onClick={() => setOpenOffer(openOffer === offer.id ? undefined : offer.id)}>
                  {openOffer === offer.id ? "Hide offer" : "View offer"}
                </button>
                {openOffer === offer.id && (offer.state === "submitted" ? (
                  <form onSubmit={(event) => void review(event, offer.id)}>
                    <label>Review reason
                      <textarea name="reason" required maxLength={500} rows={2} disabled={busy} />
                    </label>
                    <div className="intake-actions">
                      <button type="submit" value="reviewed" disabled={busy}>Mark reviewed</button>
                      <button type="submit" value="declined" className="intake-danger" disabled={busy}>Decline</button>
                    </div>
                  </form>
                ) : (
                  <div className="intake-review">
                    <strong>Review summary</strong>
                    <p>{offer.review_reason}</p>
                    {offer.reviewed_at && <p className="intake-muted">{new Date(offer.reviewed_at).toLocaleString("en-IN")}</p>}
                  </div>
                ))}
              </article>
            ))}
          </section>
        </div>
      )}
    </section>
  );
}
