import { csrfToken } from "../api/session";
import type { CampaignState, CampaignTerms } from "../campaigns/campaign";
export { formatRate as formatPaise } from "../api/procurement";

export interface CatalogPack {
  id: number;
  product_name: string;
  name: string;
  description: string;
  unit: string;
  inventory_quantity: string;
  price_paise: number;
  price_version: string;
  available_packs: number;
  // Shopfront details. Optional so older responses and test fixtures still render.
  product_id?: number;
  category?: ProductCategory;
  organic?: boolean;
  grade?: "" | "A" | "A+";
  origin?: string;
  distance_km?: number | null;
  storage_tip?: string;
  image_url?: string;
  mrp_paise?: number | null;
}

export type ProductCategory = "vegetables" | "fruits" | "leafy" | "roots" | "herbs" | "staples";

export interface Community {
  id: number;
  name: string;
}

export interface DeliveryWindow {
  id: number;
  starts_at: string;
  ends_at: string;
  delivery_fee_paise: number;
}

export interface OrderInput {
  apartment_id: number;
  window_id: number;
  campaign_id?: number;
  items: Array<{ pack_id: number; quantity: number }>;
}

export interface OrderQuote extends Omit<OrderInput, "items"> {
  campaign?: CampaignTerms;
  apartment_name: string;
  starts_at: string;
  ends_at: string;
  items: Array<OrderInput["items"][number] & {
    product_name: string;
    name: string;
    price_paise: number;
    price_version: string;
    line_total_paise: number;
  }>;
  subtotal_paise: number;
  delivery_fee_paise: number;
  total_paise: number;
  quote_version: string;
}

export interface ResidentOrder extends OrderQuote {
  id: number;
  status: "staged" | "cancelled";
  created_at: string;
  cancelled_at: string | null;
  campaign_state?: CampaignState;
  qualified_at?: string | null;
  preferences?: DeliveryPreferences;
  tracking?: OrderTracking;
  pickup_pin?: string;
  collection_available?: boolean;
  cancellation?: {
    self_service_until: string | null;
    self_service_available: boolean;
    cancelled_by: "resident" | "support" | "campaign" | null;
  };
}

export interface DeliveryPreferences {
  handover: "doorstep" | "lobby" | "security";
  handover_note: string;
  if_unavailable: "refund" | "call";
}

export type TrackingState = "ready" | "picked" | "packed" | "dispatched" | "delivered" | "failed";

export interface OrderTracking {
  state: TrackingState;
  steps: Array<{ key: "confirmed" | "pick" | "pack" | "dispatch" | "delivered" | "failed"; at: string | null }>;
  refund_paise: number;
}

export const defaultPreferences: DeliveryPreferences = { handover: "doorstep", handover_note: "", if_unavailable: "refund" };

export interface Placement extends OrderInput, Partial<DeliveryPreferences> {
  request_key: string;
  quote_version: string;
}

export interface SavedBasket {
  id: number;
  name: string;
  active: boolean;
  apartment_id: number;
  apartment_name: string;
  items: Array<{ pack_id: number; quantity: number; product_name: string; name: string; price_paise: number; available: boolean }>;
  estimated_total_paise: number;
  updated_at: string;
}

export type TicketCategory = "missing_item" | "damaged_item" | "refund" | "delivery" | "cancellation" | "other";
export type TicketStatus = "open" | "in_review" | "resolved";

export interface SupportTicket {
  id: number;
  order_id: number | null;
  category: TicketCategory;
  subject: string;
  description: string;
  status: TicketStatus;
  response: string;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
}

export const ticketCategoryLabel: Record<TicketCategory, string> = {
  missing_item: "Missing item",
  damaged_item: "Damaged or poor quality item",
  refund: "Refund or payment",
  delivery: "Delivery or handover",
  cancellation: "Cancel an order",
  other: "Something else",
};

export const ticketStatusLabel: Record<TicketStatus, string> = { open: "Open", in_review: "In review", resolved: "Resolved" };

export interface ResidentAccount {
  username: string;
  name: string;
  email: string;
  member_since: string | null;
  homes: Array<{ apartment_id: number; name: string; locality: string; city: string; tower: string; flat_number: string }>;
  orders: number;
  favorites: number;
  baskets: number;
}

export class CheckoutError extends Error {
  constructor(public status: number, public code: string, message: string, public quote?: OrderQuote) {
    super(message);
  }
}

export async function shopRequest<T>(path: string, options?: {
  body?: object; signal?: AbortSignal; method?: "PATCH" | "DELETE";
}): Promise<T> {
  const body = options?.body;
  const method = options?.method ?? (body ? "POST" : "GET");
  const response = await fetch("/api/v1/" + path, {
    cache: "no-store",
    method,
    headers: method !== "GET" ? { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: options?.signal,
  });

  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as {
      detail?: string;
      code?: string;
      quote?: OrderQuote;
    } | null;
    throw new CheckoutError(
      response.status,
      problem?.code ?? "",
      problem?.detail ?? "The service could not complete this request. Try again.",
      problem?.quote,
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function shopError(error: unknown) {
  return error instanceof CheckoutError ? error.message : "Could not reach the service. Check your connection and try again.";
}

const indianTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
});

export function formatWindow(window: Pick<DeliveryWindow, "starts_at" | "ends_at">) {
  return indianTime.formatRange(new Date(window.starts_at), new Date(window.ends_at)) + " IST";
}
