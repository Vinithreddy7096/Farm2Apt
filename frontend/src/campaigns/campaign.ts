export type CampaignState = "draft" | "open" | "qualified" | "missed" | "cancelled";

export interface CampaignTerms {
  id: number;
  minimum_orders: number;
  capacity_orders: number;
  cutoff_at: string;
}

export interface Campaign extends CampaignTerms {
  apartment_id: number;
  apartment_name: string;
  window_id: number;
  state: CampaignState;
  active_commitments: number;
  captured_orders: number;
  closed_at: string | null;
}

export const campaignLabel: Record<CampaignState, string> = {
  draft: "Draft",
  open: "Open",
  qualified: "Minimum met",
  missed: "Minimum missed",
  cancelled: "Cancelled",
};

export function canJoinCampaign(campaign: Campaign) {
  return campaign.state === "open" &&
    campaign.active_commitments < campaign.capacity_orders &&
    Date.parse(campaign.cutoff_at) > Date.now();
}

const indiaTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});

export function formatIndiaTime(value: string) {
  return indiaTime.format(new Date(value)) + " IST";
}
