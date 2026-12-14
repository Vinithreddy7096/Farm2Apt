import { useEffect, useState } from "react";
import { formatIndiaTime } from "../campaigns/campaign";
import { formatPaise, shopError, shopRequest, type ResidentOrder } from "../checkout/residentApi";
import useOnline from "../checkout/useOnline";
import { Icon } from "../landing/icons";
import { paymentLabel, refundLabel, type PaymentRecord, type Refund, type SimulationScenario } from "./payment";
import { openCheckout } from "./razorpayCheckout";

function RefundList({ refunds }: { refunds: Refund[] }) {
  if (!refunds.length) return null;

  return (
    <ul className="p5-rows">
      {refunds.map((refund) => (
        <li key={refund.id}>
          <div className="p5-card-heading">
            <strong>{refundLabel[refund.status]}</strong>
            <strong>{formatPaise(refund.amount_paise)}</strong>
          </div>
          <p>{refund.reason}</p>
        </li>
      ))}
    </ul>
  );
}

export default function ResidentPayment({ order, refreshOrder }: { order: ResidentOrder; refreshOrder: () => void }) {
  const online = useOnline();
  const [record, setRecord] = useState<PaymentRecord>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState(0);
  const [notice, setNotice] = useState("");
  const path = "orders/" + order.id + "/payment/";
  const payment = record?.payment;
  const confirming = record?.confirmation_pending;
  const open = order.status === "staged" && order.campaign_state === "open";

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setError("");
    void shopRequest<PaymentRecord>(path, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setRecord(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(shopError(cause));
    });
    return () => controller.abort();
  }, [checks, online, path]);

  /** Starts or resumes the Razorpay order, then opens Checkout. The server confirms the result. */
  async function payWithRazorpay() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const current = record?.checkout ? record : await shopRequest<PaymentRecord>(path, { body: {} });
      setRecord(current);
      if (!current.checkout) {
        setNotice("This payment can no longer be completed here. Refresh payment status.");
        return;
      }
      await openCheckout(current.checkout, {
        paid: (result) => {
          setBusy(true);
          void shopRequest<PaymentRecord>(path + "razorpay/", {
            body: { razorpay_payment_id: result.razorpay_payment_id, razorpay_signature: result.razorpay_signature },
          }).then((updated) => {
            setRecord(updated);
            setNotice(updated.detail ?? "");
            refreshOrder();
          }).catch((cause: unknown) => {
            setError(shopError(cause));
            setChecks((value) => value + 1);
          }).finally(() => setBusy(false));
        },
        failed: (reason) => setNotice(reason + " You can try again with another UPI app, card or bank."),
        closed: () => setChecks((value) => value + 1),
      });
    } catch (cause) {
      setError(cause instanceof Error && !("status" in cause) ? cause.message : shopError(cause));
    } finally {
      setBusy(false);
    }
  }

  async function perform(scenario?: SimulationScenario) {
    setBusy(true);
    setError("");
    try {
      const updated = await shopRequest<PaymentRecord>(scenario ? path + "simulate/" : path, {
        body: scenario ? { scenario } : {},
      });
      setRecord(updated);
    } catch (cause) {
      // Read the current provider state before offering another operation.
      setRecord(undefined);
      setError(shopError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="p5-payment" aria-labelledby="resident-payment-title" aria-busy={busy}>
      <h3 id="resident-payment-title">Payment and refunds</h3>
      {!online && <p>You’re offline. Reconnect to check your payment.</p>}
      {!record && !error && online && <p role="status">Checking payment status…</p>}
      {error && <p className="shop-feedback" role="alert">{error}</p>}
      {open && record && !payment && (
        <div className="pay-intro">
          <p className="pay-amount"><small>Payable</small>{formatPaise(order.total_paise)}</p>
          <p className="shop-muted">Order #{order.id} · {record.gateway === "razorpay"
            ? "Secure checkout through Razorpay."
            : `UPI through the Farm2Apartment payment gateway${record.simulation_enabled ? " (simulated in this environment)" : ""}.`}</p>
        </div>
      )}
      {notice && <p className="shop-feedback" role="status">{notice}</p>}
      {payment && (
        <div className={"p5-payment-status pay-state pay-state--" + (payment.status === "captured" ? "success" : payment.status === "pending" ? "pending" : "failed")} role="status">
          <span className="pay-state-icon" aria-hidden="true">
            {payment.status === "pending" ? <span className="pay-spinner" /> : <Icon name={payment.status === "captured" ? "checkCircle" : "error"} size={28} />}
          </span>
          <strong>{paymentLabel[payment.status]}</strong>
          <p>{formatPaise(payment.amount_paise)}{payment.captured_at && " · " + formatIndiaTime(payment.captured_at)}</p>
          {confirming && <p>Confirmation is pending. Refresh payment status for the latest result.</p>}
          {(payment.status === "failed" || payment.status === "timed_out") && <p>Start a new checkout if the campaign is still open.</p>}
        </div>
      )}
      {record && !payment && <p>{open ? "Payment hasn’t started." : "No payment was collected."}</p>}
      {record && !record.gateway && !record.simulation_enabled && !payment && open && <p>Online payments are unavailable in this environment.</p>}
      {record?.gateway === "razorpay" && open && (!payment || payment.status === "pending") && (
        <p className="shop-muted">Pay securely with UPI, cards or netbanking through Razorpay. Your payment details never reach Farm2Apartment.</p>
      )}
      <div className="shop-buttons">
        {open && record?.gateway === "razorpay" && (!payment || (payment.status === "pending" && record.checkout)) && (
          <button type="button" disabled={busy || !online} onClick={() => void payWithRazorpay()}>
            {busy ? "Opening secure checkout…" : "Pay " + formatPaise(payment?.amount_paise ?? order.total_paise) + " securely"}
          </button>
        )}
        {open && record?.simulation_enabled && !payment && (
          <button type="button" disabled={busy || !online} onClick={() => void perform()}>Start simulated payment</button>
        )}
        {open && record?.simulation_enabled && !confirming && payment?.status === "pending" && (
          <>
            <button type="button" disabled={busy || !online} onClick={() => void perform("capture")}>Simulate capture</button>
            <button type="button" className="shop-outline" disabled={busy || !online} onClick={() => void perform("failure")}>Simulate failure</button>
            <button type="button" className="shop-outline" disabled={busy || !online} onClick={() => void perform("timeout")}>Simulate timeout</button>
          </>
        )}
        <button type="button" className="shop-outline" disabled={busy || !online} onClick={() => {
          refreshOrder();
          setChecks((value) => value + 1);
        }}>Refresh payment status</button>
      </div>
      <RefundList refunds={record?.refunds ?? []} />
    </section>
  );
}
