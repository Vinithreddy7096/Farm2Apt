import { request, shrink } from "../farmer/api";

export { message } from "../farmer/api";

export type PickupStatus = "assigned" | "arrived" | "picked_up" | "at_hub";

export interface Pickup {
  order_id: number;
  product: string;
  unit: string;
  quantity: string;
  grade: "A" | "B" | "";
  expected_crates: number | null;
  pickup_at: string | null;
  ready_at: string | null;
  supplier_response: "pending" | "accepted" | "declined";
  status: PickupStatus;
  arrived_at: string | null;
  picked_up_at: string | null;
  hub_drop_off_at: string | null;
  lot_code: string | null;
  crates: number | null;
  net_weight_kg: string | null;
  temperature_c: string | null;
  notes: string;
  photos: number[];
  received_quantity: string;
  farmer: {
    name: string;
    mobile: string;
    village: string;
    farm: { name: string; village: string; latitude: string | null; longitude: string | null } | null;
  };
}

export interface Handover {
  id: number;
  arrived_at: string;
  order_ids: number[];
  code_active: boolean;
  locked_until: string | null;
  confirmed_at: string | null;
  received_by_name: string;
  proof_at: string | null;
  photos: number[];
  signature: number | null;
}

export interface Community {
  apartment_id: number;
  name: string;
  locality: string;
  city: string;
  starts_at: string | null;
  ends_at: string | null;
  orders: Array<{ order_id: number; handover: string; items: number; loaded: boolean; drop_off_at: string | null }>;
  bags: number;
  loaded: number;
  handover: Handover | null;
}

export interface Tasks {
  driver: { name: string; vehicle_number: string; vehicle_type: string };
  hub: string;
  date: string;
  verified_collection: boolean;
  pickups: Pickup[];
  communities: Community[];
  done_today: { pickups: number; handovers: number };
}

export interface Incident {
  id: number;
  kind: string;
  delay_minutes: number | null;
  apartment: string | null;
  order_id: number | null;
  description: string;
  status: "open" | "acknowledged";
  response: string;
  created_at: string;
  photos: number[];
}

export interface History {
  week_start: string;
  trips: number;
  on_time_rate: number | null;
  kg_hauled: string;
  entries: Array<{ kind: "pickup" | "hub" | "community" | "order"; at: string; title: string; detail: string; kg: string | null; status: string }>;
}

export const tasksPath = "driver/tasks/";

export async function upload(path: string, fields: Record<string, string | number | null | undefined>, files: Record<string, Blob | Blob[] | undefined>) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined && value !== null && value !== "") body.set(key, String(value));
  for (const [key, value] of Object.entries(files)) {
    for (const file of Array.isArray(value) ? value : value ? [value] : []) {
      const prepared = file instanceof File ? await shrink(file) : file;
      // Shrunk photos are re-encoded as JPEG; a drawn signature arrives as a PNG blob.
      const name = !(file instanceof File) ? `${key}.png` : prepared === file ? file.name : "photo.jpg";
      body.append(key, prepared, name);
    }
  }
  return request<unknown>(path, { method: "POST", body });
}

export const photoUrl = (id: number) => `/api/v1/driver/photos/${id}/`;

/** A maps link the driver opens in their navigation app. */
export function directions(place: { latitude?: string | null; longitude?: string | null; query?: string }) {
  const destination = place.latitude && place.longitude ? `${place.latitude},${place.longitude}` : place.query ?? "";
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}

const timeFormat = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
export function clock(value: string | null) {
  return value ? timeFormat.format(new Date(value)) : "";
}
export function slot(starts: string | null, ends: string | null) {
  return starts && ends ? `${clock(starts)} – ${clock(ends)}` : "Today";
}
