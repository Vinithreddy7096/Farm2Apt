# Razorpay payments

Campaign orders are paid through Razorpay Standard Checkout (UPI, cards, netbanking). Without Razorpay keys, local and sandbox environments keep using the payment simulator.

## How a payment flows

1. The resident chooses **Pay securely**. Django creates a Razorpay order for the saved order total. The order's `receipt` is the payment attempt's ID, and that attempt stays open for 10 minutes or until the campaign cutoff, whichever comes first.
2. The browser opens Razorpay Checkout with the public key ID and that order ID. Card and UPI details go only to Razorpay.
3. A payment is confirmed in any of three ways, and they all record the same event, so it is applied only once:
   - **Browser result.** Django checks the signature over `our order ID | payment ID` with the key secret, then reads the payment back from Razorpay.
   - **Webhook.** `POST /api/v1/payments/razorpay/webhook/`, signed with the webhook secret.
   - **Sweep.** Every 10 seconds, the worker checks pending attempts older than 30 seconds.
4. A failed try does not cancel the order, because the resident can retry in the same Checkout. If no capture arrives before the window ends, the attempt times out and the order is cancelled. A capture that arrives after that is refunded automatically.
5. Refunds (cancellations, short shipments, late captures) are created with Razorpay's `X-Refund-Idempotency` header and the refund's own ID as `receipt`. Before creating a refund, Django looks for one with that receipt, so a retry never refunds twice. Pending refunds are checked again every 5 minutes, and `refund.processed` and `refund.failed` webhooks settle them. After 5 failed attempts to reach Razorpay, a refund goes to Finance for review.

## Setup

1. In the Razorpay Dashboard, in **Test mode**, generate API keys (Account & Settings, API Keys).
2. Add a webhook (Account & Settings, Webhooks):
   - URL: `https://farm2apt-backend.onrender.com/api/v1/payments/razorpay/webhook/`
   - Secret: a random string of at least 16 characters (32 or more recommended).
   - Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`.
3. Keep **Payment Capture** on automatic, which is the default for payments made through the Orders API.
4. On Render, set these variables on the web service **and** the worker:
   - `RAZORPAY_KEY_ID`: begins `rzp_test_` on staging. Production refuses test keys, and staging refuses live keys.
   - `RAZORPAY_KEY_SECRET`
   - `RAZORPAY_WEBHOOK_SECRET`
5. Apply migration `payments.0003_razorpay_provider` with the migration credential. It only adds columns, so no new grants are needed.

Never put the key secret or webhook secret in Vercel or any `VITE_` variable. The browser only receives the key ID.

## Testing in test mode

- **UPI:** `success@razorpay` succeeds and `failure@razorpay` fails.
- **Cards:** Visa `4100 2800 0000 1007`, Mastercard `5500 6700 0000 1002`, RuPay `6527 6589 0000 1005`, each with any future expiry date and any CVV.
- **Expected results:**
  - After a capture, the order's payment shows "Payment captured", and Finance reconciliation lists the attempt.
  - Cancelling a paid order before the cutoff creates a refund that appears in the Razorpay Dashboard and settles as "Refund sent".

## Going live

After Razorpay completes KYC, generate live keys and a live webhook with a new secret, and set them on the production services only. Test keys and live keys never share an environment.
