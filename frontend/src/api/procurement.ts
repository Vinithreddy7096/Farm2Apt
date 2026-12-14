import { IntakeError, intakeMessage, intakeRequest, type Unit } from "./intake";

export const ordersPath = "staff/purchase-orders/";
export const orderPath = (id: number) => `${ordersPath}${id}/`;

export interface ReceivingOrder {
  id: number;
  product: string;
  unit: Unit;
  status: "draft" | "issued";
  quantity: string;
  received_quantity: string;
  remaining_quantity: string;
  pickup_at: string | null;
  supplier_response: "pending" | "accepted" | "declined";
  ready_at: string | null;
  crates: number | null;
  pickup?: import("../fulfillment/DriverPanels").PickupSummary | null;
}
export interface OrderAdjustment {
  id: number;
  quantity: string;
  price_paise: number;
  reason: string;
  note: string;
  status: "open" | "approved" | "rejected" | "withdrawn";
  response: string;
  created_at: string;
}
export interface Order extends ReceivingOrder {
  offer_id: number;
  supplier_username: string;
  original_quantity: string;
  original_price_paise: number;
  price_paise: number;
  responded_at: string | null;
  response_reason: string;
  adjustments: OrderAdjustment[];
  history: Array<{
    action: string;
    actor_id: number | null;
    reason: string;
    before: Partial<Terms>;
    after: Partial<Terms>;
    created_at: string;
  }>;
}
export interface Terms {
  quantity: string;
  price_paise: number;
}
export interface Lot {
  id: number;
  code: string;
  on_hand: string;
  held: string;
  available: string;
  restricted_at: string | null;
}
export interface Receipt {
  id: number;
  accepted: string;
  rejected: string;
  quarantined: string;
  rejected_reason: string;
  quarantine_reason: string;
  lot: Lot;
}
export interface ReceivingDetail extends ReceivingOrder {
  receipts: Receipt[];
}

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
export function formatRate(paise: number) {
  return inr.format(paise / 100);
}
export function parseRate(value: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) {
    throw new Error("Enter an INR rate with up to two decimal places.");
  }
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export function staffError(error: unknown) {
  if (error instanceof IntakeError) {
    return Object.values(error.fields).filter(Boolean).join(" ") || intakeMessage(error);
  }
  return error instanceof Error ? error.message : "Could not complete the action. Try again.";
}
export function writeStaff<T>(path: string, body: object, method: "POST" | "PATCH" = "POST") {
  return intakeRequest<T>(path, { method, body });
}
