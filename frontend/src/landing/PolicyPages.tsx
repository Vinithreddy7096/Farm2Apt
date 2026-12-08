import type { ReactNode } from "react";
import { workspacePath } from "../workspace/routes";
import { Icon } from "./icons";
import PublicPage from "./PublicPage";
import { publicRoutes, supportEmail } from "./siteLinks";

interface PolicySection {
  id: string;
  title: string;
  copy: ReactNode;
}

function PolicyPage({ title, summary, sections }: { title: string; summary: string; sections: PolicySection[] }) {
  return (
    <PublicPage>
      <header className="resource-band">
        <div className="hiw-container resource-stack">
          <h1>{title}</h1>
          <p className="hiw-lede">{summary}</p>
          <div className="hiw-actions">
            <span className="hiw-badge">Draft for review</span>
            <button className="resource-print" type="button" onClick={() => window.print()}>Print document</button>
          </div>
        </div>
      </header>
      <div className="hiw-container resource-section resource-doc-grid">
        <nav className="hiw-panel resource-stack resource-toc" aria-label="Table of contents">
          <h2>Table of Contents</h2>
          {sections.map(({ id, title: heading }) => <a key={id} href={"#" + id}>{heading}</a>)}
        </nav>
        <div className="resource-stack">
          {sections.map(({ id, title: heading, copy }) => (
            <section className="hiw-panel resource-stack" key={id} id={id} aria-labelledby={id + "-title"}>
              <h2 id={id + "-title"}>{heading}</h2>
              <p>{copy}</p>
            </section>
          ))}
        </div>
      </div>
    </PublicPage>
  );
}

export function PrivacyPage() {
  return (
    <PolicyPage title="Privacy Policy" summary="A draft overview of the information used by the current Farm2Apartment workflows."
      sections={[
        { id: "information", title: "Information We Collect", copy: "The platform uses account and community details to manage memberships, apartment registrations, service requests and launch waitlists. Orders retain pack quantities, prices and collection windows." },
        { id: "how-we-use-data", title: "How We Use Data", copy: "We use the information to review community applications, scope access to the right workspace, and manage procurement, orders, handoffs, refunds and settlements." },
        { id: "community-privacy", title: "Community & Payment Access", copy: "Residents see their own order history. Coordinators receive the handoff details for their assigned apartments. Supplier and Finance records follow their workspace permissions." },
        { id: "retention", title: "Data Retention", copy: "Retention periods and procedures for account requests are pending policy approval." },
        { id: "privacy-questions", title: "Contact Us", copy: <>Send privacy questions to <a href={"mailto:" + supportEmail}>{supportEmail}</a>.</> },
      ]} />
  );
}

export function TermsPage() {
  return (
    <PolicyPage title="Terms and Conditions" summary="Draft terms for the community ordering and farmer partnership workflows."
      sections={[
        { id: "platform-role", title: "Platform Role & Managed Commerce", copy: "Farm2Apartment coordinates supply offers, produce procurement and delivery for apartment communities. Procurement records the agreed quantity and rate on issued purchase orders." },
        { id: "community-enrollment", title: "Community Enrollment", copy: "Apartment registrations and resident join requests are reviewed before community access is granted. Use the account associated with your own membership or workspace." },
        { id: "ordering-and-pricing", title: "Ordering & Pricing", copy: "Review pack sizes, quantities, prices and delivery fees before placing an order. Group-order eligibility depends on the campaign shown at checkout." },
        { id: "delivery", title: "Delivery & Acceptance", copy: "Follow the collection window and handoff instructions shown for your order. Report missing or damaged items with the order reference so the team can review them." },
        { id: "cancellations", title: "Cancellations & Refunds", copy: <>See the <a href={publicRoutes.refunds}>cancellation and refund guide</a> for the current order workflow.</> },
        { id: "terms-questions", title: "Questions About These Terms", copy: <>Contact <a href={publicRoutes.contact}>customer support</a> for questions about the draft terms.</> },
      ]} />
  );
}

const refundQuestions = [
  ["Where can I find my cutoff?", "Look at the campaign and its cancellation details in the resident workspace."],
  ["Can support cancel after the cutoff?", "Support can review the circumstances and the order's fulfillment status. Share the order reference when you contact the team."],
  ["How do I know if my refund has been recorded?", "Open the payment and refund section for the order. If the status is unclear, contact support with the order number."],
];

export function RefundPage() {
  return (
    <PublicPage>
      <section className="hiw-container resource-section resource-stack">
        <div className="hiw-panel resource-stack resource-policy-hero">
          <h1>Refund &amp; Cancellation Policy</h1>
          <p className="hiw-lede">Check the cutoff shown for your order and learn how to report a delivery or quality issue.</p>
          <span className="hiw-badge">Draft for review</span>
        </div>
        <div className="resource-split">
          <article className="hiw-panel resource-stack"><Icon name="clock" size={24} /><h2>Order Cancellation Cutoff Windows</h2>
            <div className="resource-note"><h3>Before the campaign cutoff</h3><p>Eligible group orders can be cancelled from the resident workspace while the campaign is open.</p></div>
            <div className="resource-note resource-note-warm"><h3>At or after the cutoff</h3><p>Self-service cancellation closes. Contact support to review your order.</p></div>
          </article>
          <article className="hiw-panel resource-stack"><Icon name="checkCircle" size={24} /><h2>Quality-Issue Reporting</h2>
            <p>Share your order number, the affected items and a description of what you received. Keep relevant evidence available for the support team.</p>
            <a href={publicRoutes.contact + "?topic=Order%20or%20delivery"}>Report an order issue</a>
          </article>
        </div>
        <h2>Resolution &amp; Refund Status</h2>
        <div className="resource-grid">
          <article className="hiw-panel resource-stack"><h3>Missed campaign minimum</h3><p>When a campaign misses its minimum, it closes and qualifying captured payments are queued for refund.</p></article>
          <article className="hiw-panel resource-stack"><h3>Short or failed delivery</h3><p>Refunds account for missing packs or a failed handoff and any amount already refunded.</p></article>
          <article className="hiw-panel resource-stack"><h3>Track your order</h3><p>Open the order for the latest recorded payment and refund information.</p><a href={workspacePath("resident")}>Resident workspace</a></article>
        </div>
        <div className="resource-split">
          <section className="hiw-panel resource-stack"><h2>Frequently Asked Questions</h2>
            {refundQuestions.map(([question, answer]) => <details className="resource-disclosure" key={question}><summary>{question}</summary><p>{answer}</p></details>)}
          </section>
          <aside className="resource-banner resource-stack"><h2>Need Help With an Order?</h2><p>Have the order number ready when contacting support.</p>
            <a className="hiw-button hiw-button--light" href={publicRoutes.contact}>Contact support</a>
          </aside>
        </div>
      </section>
    </PublicPage>
  );
}
