import { IntakeError, intakeMessage, intakeRequest, type Offer, type SupplierStatus, type Unit } from "../api/intake";

export { IntakeError, intakeRequest as request };

export type Grade = "A" | "B" | "";
export type Language = "en" | "hi" | "te";

export interface FarmerOffer extends Offer {
  grade: Grade;
  purchase_order_id: number | null;
  photos: number[];
  created_at: string;
  updated_at: string;
}

export interface Application {
  supplier_id: number;
  status: SupplierStatus;
  editable: boolean;
  submitted_at: string | null;
  review_reason: string;
  missing: string[];
  hub: { name: string; configured: boolean; radius_km: number };
  supplier_type: "individual" | "fpo";
  full_name: string;
  mobile: string;
  village: string;
  district: string;
  pin_code: string;
  fpo_name: string;
  language: Language;
  notify_new_orders: boolean;
  notify_pickup: boolean;
  notify_settlements: boolean;
  notify_voice_calls: boolean;
}

export interface Crop { crop: string; acres: string }

export interface Farm {
  id: number;
  name: string;
  area_acres: string;
  farming_type: "conventional" | "organic" | "polyhouse";
  irrigation: string[];
  soil_type: string;
  village: string;
  latitude: string | null;
  longitude: string | null;
  region: string;
  crops: Crop[];
  season: "" | "kharif" | "rabi" | "year_round";
  is_primary: boolean;
  hub_distance_km: number | null;
  within_radius: boolean | null;
  photos: number[];
}

export type DocumentKind =
  | "identity_front" | "identity_back" | "pan" | "land_record" | "bank_proof" | "certificate"
  | "farm_photo" | "produce_photo" | "evidence";

export interface Doc {
  id: number;
  kind: DocumentKind;
  farm_id: number | null;
  offer_id: number | null;
  ticket_id: number | null;
  name: string;
  content_type: string;
  size: number;
  uploaded_at: string;
}

export interface PayoutAccount {
  id: number;
  holder_name: string;
  bank_name: string;
  account_number: string;
  ifsc: string;
  upi_id: string;
  status: "pending" | "verified" | "rejected";
  review_reason: string;
  is_primary: boolean;
  verified_at: string | null;
  created_at: string;
}

export interface QualityReceipt {
  id: number;
  created_at: string;
  accepted: string;
  rejected: string;
  quarantined: string;
  rejected_reason: string;
  quarantine_reason: string;
  released: string;
  quarantine_rejected: string;
}

export interface OrderSettlement {
  id: number;
  status: "draft" | "approved" | "paid";
  total_paise: number;
  approved_at: string | null;
  paid_at: string | null;
  payout_reference: string | null;
}

export interface Adjustment {
  id: number;
  quantity: string;
  price_paise: number;
  reason: "weather" | "partial_harvest" | "market_rate" | "other";
  note: string;
  status: "open" | "approved" | "rejected" | "withdrawn";
  response: string;
  created_at: string;
  resolved_at: string | null;
}

export type Stage = "new" | "accepted" | "ready" | "collected" | "received" | "settled" | "declined";

export interface FarmerOrder {
  id: number;
  offer_id: number;
  product: string;
  unit: Unit;
  grade: Grade;
  harvest_start: string;
  harvest_end: string;
  quantity: string;
  price_paise: number;
  original_quantity: string;
  original_price_paise: number;
  issued_at: string | null;
  pickup_at: string | null;
  supplier_response: "pending" | "accepted" | "declined";
  responded_at: string | null;
  response_reason: string;
  ready_at: string | null;
  crates: number | null;
  received_quantity: string;
  remaining_quantity: string;
  stage: Stage;
  quality: { accepted: string; rejected: string; held: string; receipts: QualityReceipt[] };
  settlements: OrderSettlement[];
  adjustments: Adjustment[];
  /** The driver's farm-gate collection, once procurement assigns a pickup driver. */
  pickup?: {
    driver: string; arrived_at: string | null; picked_up_at: string | null; lot_code: string | null;
    crates: number | null; net_weight_kg: string | null; hub_drop_off_at: string | null;
  } | null;
  events: Array<{ action: string; created_at: string; before?: Record<string, unknown>; after?: Record<string, unknown> }>;
}

export interface FarmerSettlement {
  id: number;
  order_id: number;
  product: string;
  unit: string;
  status: "draft" | "approved" | "paid";
  total_paise: number;
  approved_at: string | null;
  paid_at: string | null;
  payout_reference: string | null;
  created_at: string;
  paid_to: string;
  rate_paise: number;
  order_quantity: string;
  original_price_paise: number;
  lines: Array<{ id: number; receipt_id: number; acceptance: string; quantity: string; rate_paise: number; amount_paise: number }>;
  adjustments: Array<{ amount_paise: number; reason: string; created_at: string }>;
}

export type TicketCategory = "support" | "qc_dispute" | "weight_dispute" | "rate_dispute" | "missing_payment";

export interface Ticket {
  id: number;
  category: TicketCategory;
  subject: string;
  reason: string;
  status: "open" | "in_review" | "resolved";
  order_id: number | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  messages: Array<{ id: number; from_staff: boolean; body: string; created_at: string }>;
  attachments: number[];
}

export function message(error: unknown) {
  if (error instanceof IntakeError) {
    const fields = Object.entries(error.fields).filter(([key]) => key !== "missing").map(([, value]) => value);
    return fields.filter(Boolean).join(" ") || intakeMessage(error);
  }
  return error instanceof Error ? error.message : "Could not complete this request. Try again.";
}

export function fieldErrors(error: unknown): Record<string, string> {
  return error instanceof IntakeError ? error.fields : {};
}

const rupeeWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const rupeeExact = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });

/** ₹9,000 for whole rupees, ₹8,576.40 otherwise. */
export function money(paise: number, exact = false) {
  return exact || paise % 100 !== 0 ? rupeeExact.format(paise / 100) : rupeeWhole.format(paise / 100);
}

export function rate(paise: number, unit: string) {
  return `${money(paise)}/${unit}`;
}

export function qty(value: string | number, unit?: string) {
  const amount = Number(value);
  const text = amount.toLocaleString("en-IN", { maximumFractionDigits: 3 });
  return unit ? `${text} ${unit}` : text;
}

/** Paise for a quantity of produce at a rate, rounded half-up like settlements. */
export function value(quantity: string | number, ratePaise: number) {
  return Math.round(Number(quantity) * ratePaise);
}

export function parseRupees(input: string) {
  const text = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return paise > 0 ? paise : null;
}

const day = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const shortDay = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Dates without a time (harvest dates) are calendar days, so read them as UTC midnight. */
export function harvestDay(date: string) {
  return new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(date));
}
export function when(timestamp: string) {
  return `${day.format(new Date(timestamp))} · ${time.format(new Date(timestamp))}`;
}
export function dateOnly(timestamp: string) {
  return shortDay.format(new Date(timestamp));
}
export function clock(timestamp: string) {
  return time.format(new Date(timestamp));
}

export function todayIso(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  return parts;
}

export function poNumber(id: number) {
  return `PO-${String(id).padStart(4, "0")}`;
}

export function documentUrl(id: number) {
  return `/api/v1/supplier/documents/${id}/file/`;
}

const PHOTO_EDGE = 1600;

/** Shrinks a camera photo before upload so it stays well under the server's size limit. PDFs pass through. */
export async function shrink(file: File): Promise<Blob & { name?: string }> {
  if (!file.type.startsWith("image/") || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, PHOTO_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1_500_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
    return blob ?? file;
  } catch {
    return file;
  }
}

export async function uploadDocument(kind: DocumentKind, file: File, links: { farm_id?: number; offer_id?: number; ticket_id?: number } = {}) {
  const body = new FormData();
  body.set("kind", kind);
  const prepared = await shrink(file);
  const name = prepared === file ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg";
  body.set("file", prepared, name);
  for (const [key, entry] of Object.entries(links)) if (entry) body.set(key, String(entry));
  return intakeRequest<Doc>("supplier/documents/", { method: "POST", body });
}

export const crops = [
  { name: "Tomatoes", note: "Desi & hybrid" },
  { name: "Okra", note: "Bhindi" },
  { name: "Spinach", note: "Palak" },
  { name: "Coriander", note: "Dhania" },
  { name: "Green chillies", note: "Mirchi" },
  { name: "Bottle gourd", note: "Lauki / Sorakaya" },
  { name: "Onions", note: "Red" },
  { name: "Brinjal", note: "Vankaya" },
];

export const missingLabels: Record<string, string> = {
  full_name: "Your full name", mobile: "Mobile number", village: "Village or mandal", district: "District",
  pin_code: "PIN code", fpo_name: "FPO name or registration number", identity_front: "Identity proof (front)",
  identity_back: "Identity proof (back)", land_record: "Land record or lease", bank_proof: "Cancelled cheque or passbook",
  farm: "Farm details", location: "Farm location", crops: "Crops you grow", farm_photos: "At least 2 farm photos",
  payout_account: "Bank account for payouts",
};
