import type { RazorpayCheckout } from "./payment";

interface CheckoutSuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface CheckoutFailure {
  error?: { description?: string; reason?: string };
}

interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", handler: (response: CheckoutFailure) => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

const scriptUrl = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<void> | undefined;

/** Loads Razorpay's Checkout script once, when a resident first chooses to pay. */
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new Error("Razorpay Checkout could not be loaded. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Opens Razorpay Checkout for our server-created order. Card and UPI details never touch this app. */
export async function openCheckout(checkout: RazorpayCheckout, events: {
  paid: (result: CheckoutSuccess) => void;
  failed: (reason: string) => void;
  closed: () => void;
}) {
  await loadCheckout();
  if (!window.Razorpay) throw new Error("Razorpay Checkout could not be loaded.");
  const instance = new window.Razorpay({
    key: checkout.key_id,
    order_id: checkout.order_id,
    amount: checkout.amount_paise,
    currency: checkout.currency,
    name: checkout.name,
    description: checkout.description,
    image: window.location.origin + "/brand/logo-mark.png",
    theme: { color: "#166534" },
    handler: events.paid,
    modal: { ondismiss: events.closed },
  });
  instance.on("payment.failed", (response) => {
    events.failed(response.error?.description || "The payment didn't go through.");
  });
  instance.open();
}
