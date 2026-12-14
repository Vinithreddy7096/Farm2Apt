export type PaymentStatus = "pending" | "captured" | "failed" | "timed_out";
export type RefundStatus = "pending" | "succeeded" | "exception";
export type SimulationScenario = "capture" | "failure" | "timeout";

export interface Payment {
  id: string;
  status: PaymentStatus;
  amount_paise: number;
  currency: "INR";
  provider_payment_id: string;
  provider?: "simulated" | "razorpay";
  captured_at: string | null;
  created_at: string;
  expires_at: string;
}

export interface Refund {
  id: number;
  amount_paise: number;
  status: RefundStatus;
  reason: string;
  created_at: string;
  resolved_at: string | null;
  resolution_reason: string;
  provider_refund_id: string;
}

export interface RazorpayCheckout {
  key_id: string;
  order_id: string;
  amount_paise: number;
  currency: "INR";
  name: string;
  description: string;
}

export interface PaymentRecord {
  payment: Payment | null;
  refunds: Refund[];
  simulation_enabled: boolean;
  confirmation_pending: boolean;
  gateway?: "razorpay" | "simulated" | null;
  checkout?: RazorpayCheckout | null;
  detail?: string;
}

export const paymentLabel: Record<PaymentStatus, string> = {
  pending: "Awaiting payment confirmation",
  captured: "Payment captured",
  failed: "Payment failed",
  timed_out: "Payment timed out",
};

export const refundLabel: Record<RefundStatus, string> = {
  pending: "Refund pending",
  succeeded: "Refund sent",
  exception: "Refund needs review",
};
