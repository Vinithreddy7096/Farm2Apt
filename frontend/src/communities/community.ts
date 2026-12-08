import { IntakeError } from "../api/intake";

export const staffCommunities = "staff/communities/";

export interface Community {
  id: number;
  name: string;
}

export interface StaffCommunity extends Community {
  pilot_approved: boolean;
  launch_listed: boolean;
  join_code: string;
  locality: string;
  city: string;
  pin_code: string;
  towers: string[];
}

export interface Enrollment {
  username: string;
  active: boolean;
}

export interface HandoffWindow {
  id: number;
  starts_at: string;
  ends_at: string;
}

export interface StaffWindow extends HandoffWindow {
  delivery_fee_paise: number;
  active: boolean;
}

export interface StaffCommunityDetails extends StaffCommunity {
  memberships: Enrollment[];
  coordinators: Enrollment[];
  windows: StaffWindow[];
  launch_waitlist: Array<{ contact: string; created_at: string }>;
}

export interface AssignedCommunity extends Community {
  windows: HandoffWindow[];
}

export type Mutation = (work: () => Promise<void>, success: string) => Promise<boolean>;

const windowTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "short",
  hour12: false,
});
const windowInput = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const rupee = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function formatWindow(window: HandoffWindow) {
  return windowTime.formatRange(new Date(window.starts_at), new Date(window.ends_at)) + " IST";
}

export function windowLocalValue(value?: string) {
  if (value === undefined) return "";
  const parts = Object.fromEntries(windowInput.formatToParts(new Date(value)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function formatFee(paise: number) {
  return rupee.format(paise / 100);
}

export function communityError(error: unknown) {
  if (error instanceof IntakeError) {
    if (error.status === 0) return "Could not reach the community service. Try again.";
    if (error.status === 403) return "This account cannot change community settings.";
    return Object.values(error.fields).filter(Boolean).join(" ") || error.message;
  }
  return "Could not complete the community request. Try again.";
}
