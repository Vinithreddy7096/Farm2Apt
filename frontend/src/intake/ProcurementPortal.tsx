import { useEffect, useState, type FormEvent } from "react";
import { intakeMessage, intakeRequest, type OfferState, type StaffOffer, type StaffSupplier, type SupplierProfile, type SupplierStatus } from "../api/intake";
import { EmptyState, Metric, OfferSummary, PageHead, Status, statusLabels } from "./presentation";
import { ApplicationReview } from "./StaffFarmers";

type ProfileAction = "approve" | "suspend" | "return";
const actionCopy: Record<ProfileAction, { button: string; label: string; confirm: string; done: string }> = {
  approve: { button: "Approve", label: "Approval reason", confirm: "Confirm approval", done: "Supplier approved." },
  suspend: { button: "Suspend", label: "Suspension reason", confirm: "Confirm suspension", done: "Supplier suspended." },
  return: { button: "Return for changes", label: "What should the farmer fix?", confirm: "Return application", done: "Application returned to the farmer." },
};
type ReviewState = Exclude<OfferState, "submitted">;
const supplierStatuses: SupplierStatus[] = ["pending", "returned", "approved", "suspended"];
const offerStates: OfferState[] = ["submitted", "reviewed", "declined"];

export default function ProcurementPortal({ heading }: { heading: "h1" | "h2" }) {
  const [suppliers, setSuppliers] = useState<StaffSupplier[]>();
  const [offers, setOffers] = useState<StaffOffer[]>();
  const [supplierStatus, setSupplierStatus] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [offerState, setOfferState] = useState("");
  const [profileAction, setProfileAction] = useState<{ id: number; action: ProfileAction }>();
  const [openOffer, setOpenOffer] = useState<number>();
  const [openApplication, setOpenApplication] = useState<number>();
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
      setStatus(actionCopy[action].done);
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
      <PageHead heading={heading} title="Supplier approvals" eyebrow="Procurement">
        Review supplier onboarding and incoming produce offers. Every decision records a reason.
      </PageHead>
      {loadError && <div className="intake-error"><p role="alert">{loadError}</p><button type="button" onClick={refresh}>Retry</button></div>}
      {actionError && <div className="intake-error"><p role="alert">{actionError}</p><button type="button" onClick={refresh}>Refresh queue</button></div>}
      <p role="status" className={status ? "intake-success" : undefined}>{status}</p>
      {!suppliers && !loadError && <p role="status">Loading procurement queue…</p>}
      {suppliers && offers && (
        <div className="metrics" role="group" aria-label="Queue summary">
          <Metric label="Suppliers to approve" value={suppliers.filter((profile) => profile.status === "pending").length} tone="warn" />
          <Metric label="Active suppliers" value={suppliers.filter((profile) => profile.status === "approved").length} tone="accent" />
          <Metric label="Offers to review" value={offers.filter((offer) => offer.state === "submitted").length} tone="warn" />
          <Metric label="Offers ready for ordering" value={offers.filter((offer) => offer.state === "reviewed").length} />
        </div>
      )}
      {suppliers && (
        <div className="intake-columns">
          <section className="intake-card intake-group" aria-label="Supplier profiles">
            <div className="panel-head">
              <h2>Supplier profiles</h2>
              <p className="intake-muted">Approve suppliers before they can submit offers.</p>
            </div>
            <div className="chips" role="group" aria-label="Supplier status">
              {["", ...supplierStatuses].map((value) => (
                <button type="button" key={value || "all"} className="chip" aria-pressed={supplierStatus === value}
                  onClick={() => setSupplierStatus(value)}>
                  {value ? statusLabels[value as SupplierStatus] : "All"}
                  <span className="sr-only"> suppliers</span>
                </button>
              ))}
            </div>
            {shownSuppliers?.length === 0 && <EmptyState title="No suppliers match this filter." />}
            {shownSuppliers?.map((profile) => {
              const actions: ProfileAction[] = profile.status === "approved" ? ["suspend"]
                : profile.status === "suspended" ? ["approve"]
                : profile.status === "pending" && (!profile.application || profile.application.submitted_at) ? ["approve", "return"] : [];
              const current = profileAction?.id === profile.id ? profileAction.action : undefined;
              const application = profile.application;
              return (
                <article className="intake-card intake-row" key={profile.id} aria-label={profile.username}>
                  <div className="intake-heading"><h3>{application?.full_name || profile.username}</h3><Status status={profile.status} /></div>
                  {application && (
                    <p className="intake-muted">
                      {profile.username} · {application.supplier_type === "fpo" ? "FPO" : "Individual"}{application.village ? ` · ${application.village}` : ""}
                      {" · "}{application.submitted_at ? `submitted ${new Date(application.submitted_at).toLocaleDateString("en-IN")}` : profile.status === "returned" ? "waiting for the farmer's changes" : "application in progress"}
                    </p>
                  )}
                  {application && (
                    <button type="button" className="intake-outline" aria-expanded={openApplication === profile.id}
                      onClick={() => setOpenApplication(openApplication === profile.id ? undefined : profile.id)}>
                      {openApplication === profile.id ? "Hide application" : "View application"}
                    </button>
                  )}
                  {openApplication === profile.id && <ApplicationReview supplierId={profile.id} />}
                  {current ? (
                    <form onSubmit={(event) => void saveProfile(event, profile.id, current)}>
                      <label>{actionCopy[current].label}
                        <textarea name="reason" required maxLength={500} rows={2} disabled={busy} />
                      </label>
                      <div className="intake-actions">
                        <button type="submit" className={current === "approve" ? undefined : "intake-danger"} disabled={busy}>{actionCopy[current].confirm}</button>
                        <button type="button" className="intake-outline" disabled={busy} onClick={() => setProfileAction(undefined)}>Cancel</button>
                      </div>
                    </form>
                  ) : actions.length > 0 && (
                    <div className="intake-actions">
                      {actions.map((action) => (
                        <button key={action} type="button" className={action === "approve" ? "intake-outline" : "intake-danger"} disabled={busy}
                          onClick={() => setProfileAction({ id: profile.id, action })}>{actionCopy[action].button}</button>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
          <section className="intake-card intake-group scroll-panel" aria-label="Supply offers">
            <div className="panel-head">
              <h2>Supply offers</h2>
              <p className="intake-muted">Procurement queue for incoming harvest lots.</p>
            </div>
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
            {shownOffers?.length === 0 && <EmptyState title="No offers match these filters." />}
            {shownOffers?.map((offer) => (
              <article className="intake-card intake-row" key={offer.id} aria-label={offer.product}>
                <div className="intake-heading">
                  <h3>{offer.product} <span className="intake-byline">{offer.supplier_username}</span></h3>
                  <Status status={offer.state} />
                </div>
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
                  <div className={`intake-review intake-review--${offer.state}`}>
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
