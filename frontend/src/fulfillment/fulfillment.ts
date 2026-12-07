import type { DeliveryWindow } from "../checkout/residentApi";

export type FulfillmentState = "ready" | "picked" | "packed" | "dispatched" | "delivered" | "failed";

export const fulfillmentLabel: Record<FulfillmentState, string> = {
  ready: "Ready to pick",
  picked: "Picked",
  packed: "Packed",
  dispatched: "Out for handoff",
  delivered: "Handoff complete",
  failed: "Handoff failed",
};

export interface Driver {
  id: number;
  username: string;
}

interface Handoff extends Pick<DeliveryWindow, "starts_at" | "ends_at"> {
  order_id: number;
  apartment_name: string;
  state: FulfillmentState;
  handoff_at: string | null;
}

export interface FulfillmentLine {
  id: number;
  product_name: string;
  name: string;
  ordered_quantity: number;
  picked_quantity: number | null;
  packed_quantity: number | null;
  lot_code: string;
  return: StockReturn | null;
}

export interface StockReturn {
  state: "awaiting" | "restocked" | "rejected";
  returned_quantity: number | null;
  restocked_quantity: number | null;
  reason: string;
  decided_at: string | null;
}

export interface FulfillmentOrder extends Handoff {
  items: FulfillmentLine[];
  driver: Driver | null;
  proof: string;
  refund_paise: number;
}

export interface WarehouseQueue {
  orders: FulfillmentOrder[];
  drivers: Driver[];
}

export interface DriverStop extends Handoff {
  items: Array<{ product_name: string; name: string; quantity: number }>;
}
