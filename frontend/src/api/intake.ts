import { csrfToken } from "./session";

export type SupplierStatus = "pending" | "approved" | "suspended" | "returned";
export type OfferState = "submitted" | "reviewed" | "declined" | "withdrawn";
export const units = ["kg", "g", "piece", "bunch"] as const;
export type Unit = typeof units[number];

export interface SupplierProfile {
  id: number;
  status: SupplierStatus;
}

export interface StaffSupplier extends SupplierProfile {
  username: string;
  application: {
    full_name: string;
    supplier_type: "individual" | "fpo";
    village: string;
    district: string;
    submitted_at: string | null;
  } | null;
}

export interface OfferFields {
  product: string;
  quantity: string;
  unit: Unit;
  expected_price_paise: number;
  harvest_start: string;
  harvest_end: string;
}

export interface Offer extends OfferFields {
  id: number;
  state: OfferState;
  reviewed_at: string | null;
  review_reason: string;
}

export interface StaffOffer extends Offer {
  supplier_id: number;
  supplier_username: string;
  reviewed_by_id: number | null;
}

export class IntakeError extends Error {
  constructor(public status: number, public fields: Record<string, string>, fallback: string) {
    super(fields.detail || fallback);
  }
}

export async function intakeRequest<T>(
  path: string,
  options?: { method: "POST" | "PATCH" | "DELETE"; body?: object | FormData },
): Promise<T> {
  let response: Response;
  const upload = options?.body instanceof FormData;
  try {
    response = await fetch("/api/v1/" + path, {
      cache: "no-store",
      method: options?.method,
      // A FormData body sets its own multipart boundary header.
      headers: options
        ? { ...(upload ? {} : { "Content-Type": "application/json" }), "X-CSRFToken": await csrfToken() }
        : undefined,
      body: options?.body === undefined ? undefined : upload ? options.body as FormData : JSON.stringify(options.body),
    });
  } catch {
    throw new IntakeError(0, {}, "Could not reach the supplier service. Try again.");
  }
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const fields: Record<string, string> = {};
    if (data && typeof data === "object") {
      for (const [key, value] of Object.entries(data)) {
        if (typeof value === "string") fields[key] = value;
        if (Array.isArray(value)) fields[key] = value.filter((entry) => typeof entry === "string").join(" ");
      }
    }
    const fallback = response.status === 400
      ? "Check the highlighted fields."
      : "Could not complete this request. Try again.";
    throw new IntakeError(response.status, fields, fallback);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function intakeMessage(error: unknown) {
  if (error instanceof IntakeError) {
    return error.fields.reason || error.fields.non_field_errors || error.message;
  }
  return "Could not complete this request. Try again.";
}
