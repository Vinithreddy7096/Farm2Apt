import { campaignLabel, canJoinCampaign, formatIndiaTime, type Campaign } from "./campaign";

interface ResidentCampaignsProps {
  campaigns: Campaign[];
  selected: number | null;
  editable: boolean;
  choose: (campaign: Campaign) => void;
}

export default function ResidentCampaigns({ campaigns, selected, editable, choose }: ResidentCampaignsProps) {
  return (
    <section className="p5-campaigns" aria-labelledby="resident-campaigns-title">
      <h2 id="resident-campaigns-title">Group buying campaigns</h2>
      <div className="p5-cards">
        {campaigns.map((campaign) => {
          const joinable = canJoinCampaign(campaign);
          const full = campaign.state === "open" && campaign.active_commitments >= campaign.capacity_orders;
          return (
            <article className="p5-card p5-campaign" key={campaign.id}>
              <div className="p5-card-heading">
                <h3>{campaign.apartment_name} · Campaign #{campaign.id}</h3>
                <span className="intake-status">{full ? "Campaign full" : campaignLabel[campaign.state]}</span>
              </div>
              <p className="p5-strong">{campaign.captured_orders} of {campaign.minimum_orders} paid orders</p>
              <progress
                aria-label={"Paid orders toward the minimum for campaign " + campaign.id}
                value={Math.min(campaign.captured_orders, campaign.minimum_orders)}
                max={campaign.minimum_orders}
              />
              <dl className="p5-totals">
                <div><dt>Reserved places</dt><dd>{campaign.active_commitments} of {campaign.capacity_orders}</dd></div>
                <div><dt>Order cutoff</dt><dd><time dateTime={campaign.cutoff_at}>{formatIndiaTime(campaign.cutoff_at)}</time></dd></div>
              </dl>
              {campaign.state === "open" && !joinable && !full && <p>Checkout closed. Waiting for the campaign result.</p>}
              {campaign.state === "missed" && <p>The campaign missed its minimum. Payments for affected orders are refunded.</p>}
              {joinable && (
                <button type="button" className="shop-outline" aria-label={"Choose campaign " + campaign.id}
                  aria-pressed={selected === campaign.id} disabled={!editable} onClick={() => choose(campaign)}>
                  {selected === campaign.id ? "Campaign selected" : "Choose campaign"}
                </button>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
