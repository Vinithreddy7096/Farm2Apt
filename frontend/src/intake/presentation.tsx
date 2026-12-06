import type { Offer, OfferState, SupplierStatus } from "../api/intake";

export const statusLabels: Record<SupplierStatus | OfferState, string> = {
  pending: "Pending",
  approved: "Approved",
  suspended: "Suspended",
  submitted: "Submitted",
  reviewed: "Reviewed",
  declined: "Declined",
};

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const dateFormat = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

export function Status({ status }: { status: SupplierStatus | OfferState }) {
  return <span className={`intake-status intake-status--${status}`}>{statusLabels[status]}</span>;
}

export function OfferSummary({ offer }: { offer: Offer }) {
  return (
    <>
      <p>{Number(offer.quantity).toLocaleString("en-IN")} {offer.unit} · {rupees.format(offer.expected_price_paise / 100)} / {offer.unit}</p>
      <p className="intake-muted">Harvest {dateFormat.format(new Date(offer.harvest_start))} – {dateFormat.format(new Date(offer.harvest_end))}</p>
    </>
  );
}
