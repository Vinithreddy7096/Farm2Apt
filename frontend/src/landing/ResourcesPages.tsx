import { useEffect, useState, type FormEvent } from "react";
import { csrfToken, getIdentity, type Identity } from "../api/session";
import { workspacePath } from "../workspace/routes";
import { Icon } from "./icons";
import PublicPage from "./PublicPage";
import { publicRoutes, supportEmail } from "./siteLinks";
import { examplePin, pilotLocation } from "./location";

function emailDraft(topic: string, body: string) {
  return `mailto:${supportEmail}?subject=${encodeURIComponent(topic)}&body=${encodeURIComponent(body)}`;
}

/** Online onboarding: sign in or create an account, then start the farmer application in the farmer workspace. */
function FarmerStart() {
  const [identity, setIdentity] = useState<Identity | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    getIdentity().then(setIdentity).catch(() => setIdentity(null));
  }, []);
  async function start() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/v1/supplier/apply/", {
        method: "POST", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({ supplier_type: "individual" }),
      });
      if (!response.ok) throw new Error();
      window.location.assign(workspacePath("farmer") + "/onboarding");
    } catch {
      setError("We could not start your application. Try again.");
      setBusy(false);
    }
  }
  return (
    <div className="hiw-panel resource-stack farmer-start">
      <h3>Apply online in about 15 minutes</h3>
      <p>Register your farm, upload your documents and add a bank account from your phone. Our team reviews applications within one working day.</p>
      <ul className="farmer-start-points">
        <li><Icon name="checkCircle" size={18} /> Company purchase orders</li>
        <li><Icon name="checkCircle" size={18} /> Transparent hub weighing</li>
        <li><Icon name="checkCircle" size={18} /> Direct bank settlements, zero commission</li>
      </ul>
      {identity === undefined && <p role="status">Checking your sign-in…</p>}
      {identity === null && <a className="hiw-button" href={publicRoutes.farmer + "?sign-in"}>Get started</a>}
      {identity && (identity.roles.includes("farmer")
        ? <a className="hiw-button" href={workspacePath("farmer")}>Open your farmer workspace</a>
        : <button type="button" className="hiw-button" disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : "Start my application"}</button>)}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function FarmerApplication() {
  const [draft, setDraft] = useState("");

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const body = [
      ["Farmer name", "name"], ["Mobile number", "phone"], ["Village or taluk", "village"],
      ["District", "district"], ["PIN code", "pin"], ["Primary crops", "crops"], ["Farm acreage", "acreage"],
    ].map(([label, field]) => `${label}: ${fields.get(field)}`).join("\r\n");
    setDraft(emailDraft("Farmer partnership", body));
  }

  return (
    <form className="hiw-panel resource-stack resource-contact-form" onSubmit={prepare} onChange={() => setDraft("")}>
      <h3>Partner application details</h3>
      <p>Prepare an email with your farm details. Review and send it from your email app.</p>
      <div className="resource-field-grid">
        <label>Farmer name<input name="name" autoComplete="name" maxLength={100} required /></label>
        <label>Mobile number<input name="phone" type="tel" autoComplete="tel" pattern="[6-9][0-9]{9}" maxLength={10}
          title="10-digit Indian mobile number" placeholder="10-digit mobile number" required /></label>
        <label>Village or taluk<input name="village" maxLength={100} required /></label>
        <label>District<input name="district" maxLength={100} required /></label>
        <label>PIN code<input name="pin" inputMode="numeric" autoComplete="postal-code" pattern="[1-9][0-9]{5}" maxLength={6} placeholder={examplePin} required /></label>
        <label>Farm acreage<input name="acreage" type="number" min="0.01" step="any" required /></label>
      </div>
      <label>Primary crops<input name="crops" maxLength={200} required /></label>
      <div className="hiw-actions">
        <button type="submit">Prepare email draft</button>
        {draft && <a className="hiw-button hiw-button--outline" href={draft}>Open application email draft</a>}
      </div>
    </form>
  );
}

export function FarmerPartnerPage() {
  return (
    <PublicPage>
      <section className="hiw-container hiw-hero resource-hero">
        <div className="hiw-hero-copy">
          <h1>Sell Your Harvest Directly to Urban Apartments</h1>
          <p className="hiw-lede">Share your crops and harvest dates with Procurement. When a supply offer is approved, the team can issue a purchase order with the agreed quantity and price.</p>
          <div className="hiw-actions">
            <a className="hiw-button" href="#apply-online">Get started</a>
            <a className="hiw-button hiw-button--outline" href="#apply">Apply to partner</a>
            <a className="hiw-button hiw-button--outline" href="#farmer-process">See how it works</a>
          </div>
        </div>
        <figure className="hiw-hero-card">
          <img src="/landing/farmer.jpg" alt="A grower with a crate of harvested greens" fetchPriority="high" />
          <figcaption>Seasonal produce for apartment communities</figcaption>
        </figure>
      </section>
      <section className="resource-band" id="farmer-process">
        <div className="hiw-container resource-stack">
          <h2>From Your Harvest Calendar to Settlement</h2>
          <ol className="resource-grid">
            <li className="hiw-panel resource-stack"><Icon name="leaf" size={24} /><h3>Submit Availability &amp; Harvest Dates</h3><p>Share your crop, estimated quantity, unit, expected price and harvest window.</p></li>
            <li className="hiw-panel resource-stack"><Icon name="basket" size={24} /><h3>Review Your Purchase Order</h3><p>Procurement reviews your offer and records the agreed terms before issuing an order.</p></li>
            <li className="hiw-panel resource-stack"><Icon name="checkCircle" size={24} /><h3>Track Your Settlement</h3><p>Finance reconciles accepted produce against the agreed rate. Approved farmers can see their own settlement history.</p></li>
          </ol>
        </div>
      </section>
      <section className="hiw-container resource-section resource-split" id="apply-online">
        <div className="resource-stack">
          <h2>Apply to Become a Farm2Apartment Partner</h2>
          <p className="hiw-lede">Individual farmers and FPOs can apply online. Already a partner? Sign in to list produce and answer purchase orders.</p>
          <a className="hiw-button hiw-button--outline" href={workspacePath("farmer")}>Farmer sign-in</a>
        </div>
        <FarmerStart />
      </section>
      <section className="hiw-container resource-section resource-split" id="apply">
        <div className="resource-stack">
          <h2>Prefer to Apply by Email?</h2>
          <p className="hiw-lede">Contact the onboarding team with your growing location, primary crops and expected harvest dates.</p>
        </div>
        <FarmerApplication />
      </section>
    </PublicPage>
  );
}

const examples = [
  { name: "Farm Tomatoes", group: "Vegetables", price: "₹34/kg", image: "produce-tomato.jpg" },
  { name: "Tender Bhindi", group: "Vegetables", price: "₹48/kg", image: "produce-okra.jpg" },
  { name: "Alphonso Mangoes", group: "Fruits", price: "₹320/kg", image: "produce-mango.jpg" },
  { name: "Red Pomegranates", group: "Fruits", price: "₹160/kg", image: "produce-pomegranate.jpg" },
];
const produceFilters = ["All Produce", "Vegetables", "Fruits"];

export function PricingPage() {
  const [filter, setFilter] = useState(produceFilters[0]);
  return (
    <PublicPage>
      <section className="hiw-container hiw-hero resource-hero">
        <div className="hiw-hero-copy">
          <h1>How Direct Farm Sourcing Keeps Costs Clear</h1>
          <p className="hiw-lede">Apartment orders are pooled into one delivery window. Pack prices and any delivery fee appear in your quote before you place an order.</p>
          <a className="hiw-button" href="#produce-pricing">See sample produce prices</a>
        </div>
        <figure className="hiw-hero-card">
          <img src="/landing/home-crates.jpg" alt="Fresh produce sorted into crates" fetchPriority="high" />
        </figure>
      </section>
      <section className="resource-band">
        <div className="hiw-container resource-stack">
          <h2>Where Traditional Markups Disappear</h2>
          <div className="resource-split">
            <article className="hiw-panel resource-stack"><h3>Typical retail supply chain</h3><p>Produce may move through collection agents, wholesalers and retailers before reaching a household.</p></article>
            <article className="hiw-panel resource-stack resource-accent"><h3>Farm to apartment</h3><p>Procurement agrees the farm rate, the hub checks and packs produce, and residents collect at their community's scheduled handoff.</p></article>
          </div>
        </div>
      </section>
      <section className="hiw-container resource-section resource-stack" id="produce-pricing">
        <h2>Sample Produce Pricing (₹/kg)</h2>
        <p className="home-muted">Illustrative prices. See your current catalog and checkout quote for available packs and delivery charges.</p>
        <div className="home-chips" role="group" aria-label="Filter sample produce">
          {produceFilters.map((label) => (
            <button key={label} type="button" aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>
          ))}
        </div>
        <ul className="resource-produce">
          {examples.filter((entry) => filter === "All Produce" || entry.group === filter).map((entry) => (
            <li key={entry.name} className="hiw-panel resource-stack">
              <img src={"/landing/" + entry.image} alt="" loading="lazy" />
              <h3>{entry.name}</h3>
              <strong>{entry.price}</strong>
            </li>
          ))}
        </ul>
      </section>
      <section className="hiw-container resource-banner">
        <div className="resource-stack"><h2>Bring Direct Farm Pricing to Your Apartment</h2><p>Check whether your community has an active delivery hub.</p></div>
        <a className="hiw-button hiw-button--light" href={publicRoutes.availability}>Check availability</a>
      </section>
    </PublicPage>
  );
}

const topics = ["Residents", "Apartment RWAs", "Farmer Partners", "Orders & Delivery", "Payments & Refunds"];
const questions = [
  { topic: 0, title: "How do I check if my apartment is covered?", answer: "Search for your city or PIN code. An active community has a join link. Upcoming hubs may offer a launch waitlist.", link: publicRoutes.availability, action: "Check availability" },
  { topic: 0, title: "How do I join my apartment community?", answer: "Find your apartment, sign in and submit a join request. Community access follows the membership approval process.", link: "/join-community", action: "Find your community" },
  { topic: 1, title: "How can our RWA register an apartment?", answer: "Submit the society's location and a point of contact. The team can review delivery access and collection capacity with the association.", link: "/register-apartment", action: "Register an apartment" },
  { topic: 2, title: "How do farmers submit an offer?", answer: "Use the farmer workspace to submit a crop, quantity, expected rate and harvest window after onboarding.", link: publicRoutes.farmer, action: "Farmer partnership" },
  { topic: 2, title: "Where can I see my settlement status?", answer: "Approved farmers can view their own accepted produce and settlement status in the farmer workspace.", link: workspacePath("farmer"), action: "Open farmer workspace" },
  { topic: 3, title: "When can I cancel an order?", answer: "For an eligible group order, the campaign shows the cutoff and whether self-service cancellation is available.", link: publicRoutes.refunds, action: "Read the cancellation guide" },
  { topic: 3, title: "Where do I collect my order?", answer: "Your order shows your apartment's collection window. Check with your assigned coordinator if you need the handoff location." },
  { topic: 4, title: "What if items are missing or damaged?", answer: "Contact support with the order number and the affected items. Keep any evidence available so the team can review your case.", link: publicRoutes.contact, action: "Contact support" },
  { topic: 4, title: "How do I check a refund?", answer: "Open the order in your resident workspace to check the recorded refund status. Contact support if you need help with a discrepancy.", link: workspacePath("resident"), action: "Open your orders" },
];

export function FaqPage() {
  const [topic, setTopic] = useState(0);
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase();
  const shown = questions.filter((entry) => search
    ? (entry.title + " " + entry.answer + " " + topics[entry.topic]).toLocaleLowerCase().includes(search)
    : entry.topic === topic,
  );
  return (
    <PublicPage>
      <section className="hiw-container resource-section resource-center resource-stack">
        <h1>Frequently Asked Questions</h1>
        <p className="hiw-lede">Find answers about joining a community, ordering produce or partnering as a grower.</p>
        <label className="resource-search"><span className="sr-only">Search questions</span>
          <input type="search" placeholder="Search questions" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
        </label>
      </section>
      <section className="resource-band">
        <div className="hiw-container resource-narrow resource-stack">
          <div className="home-chips resource-tabs" role="group" aria-label="Question categories">
            {topics.map((label, index) => (
              <button key={label} type="button" aria-pressed={!search && topic === index} onClick={() => { setTopic(index); setQuery(""); }}>{label}</button>
            ))}
          </div>
          {shown.length ? shown.map((entry) => (
            <details key={entry.title} className="hiw-panel resource-disclosure">
              <summary>{entry.title}<Icon name="expand" size={18} /></summary>
              <p>{entry.answer}</p>
              {entry.link && <a href={entry.link}>{entry.action}</a>}
            </details>
          )) : <div className="hiw-panel resource-stack" role="status"><p>No matching questions found</p>
            <button type="button" onClick={() => setQuery("")}>Clear search</button>
          </div>}
          <div className="hiw-panel resource-stack">
            <h2>Still have questions?</h2>
            <a className="hiw-button" href={publicRoutes.contact}>Contact support</a>
          </div>
        </div>
      </section>
    </PublicPage>
  );
}

const supportTopics = ["Order or delivery", "Refund or cancellation", "Apartment onboarding", "Farmer partnership", "Other"];

export function ContactPage() {
  const requestedTopic = new URLSearchParams(window.location.search).get("topic");
  const [topic, setTopic] = useState(supportTopics.find((entry) => entry === requestedTopic) ?? supportTopics[0]);
  const [name, setName] = useState("");
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState("");
  const email = emailDraft(topic,
    [name && `Name: ${name}`, reference && `Order or apartment: ${reference}`, message].filter(Boolean).join("\r\n\r\n"),
  );
  return (
    <PublicPage>
      <section className="hiw-container resource-section resource-stack">
        <h1>Contact and Customer Support</h1>
        <p className="hiw-lede">Get help with orders, community applications and farmer partnerships in {pilotLocation}.</p>
        <div className="resource-split resource-contact">
          <div className="resource-stack">
            <div className="hiw-panel resource-stack"><h2>Email support</h2><a href={"mailto:" + supportEmail}>{supportEmail}</a></div>
            <div className="hiw-panel resource-stack"><h2>Order help</h2><p>Include your order number and the affected items. Keep passwords and payment details out of your message.</p><a href={publicRoutes.refunds}>Refund &amp; cancellation guide</a></div>
          </div>
          <section className="hiw-panel resource-stack resource-contact-form" aria-labelledby="contact-draft">
            <h2 id="contact-draft">Send us a message</h2>
            <p>Compose your message here, then open your email app to send it.</p>
            <label>Name<input type="text" autoComplete="name" maxLength={100} value={name} onChange={(event) => setName(event.currentTarget.value)} /></label>
            <label>Order or apartment (optional)<input type="text" maxLength={120} value={reference} onChange={(event) => setReference(event.currentTarget.value)} /></label>
            <label>Topic<select value={topic} onChange={(event) => setTopic(event.currentTarget.value)}>
              {supportTopics.map((option) => <option key={option}>{option}</option>)}
            </select></label>
            <label>Message<textarea rows={6} maxLength={1000} value={message} onChange={(event) => setMessage(event.currentTarget.value)} /></label>
            <a className="hiw-button" href={email}>Open email draft</a>
          </section>
        </div>
      </section>
    </PublicPage>
  );
}
