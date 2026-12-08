import { useState, type ComponentType, type FormEvent } from "react";
import useOnline from "../checkout/useOnline";
import { workspacePath } from "../workspace/routes";
import HowItWorksPage, { howItWorksPath } from "./HowItWorksPage";
import AboutPage, { aboutPath } from "./AboutPage";
import JoinCommunityPage, { joinCommunityPath } from "./JoinCommunityPage";
import RegisterApartmentPage, { registerApartmentPath } from "./RegisterApartmentPage";
import { Icon, type IconName } from "./icons";
import SiteHeader from "./SiteHeader";
import "./landing.css";
import "./howItWorks.css";
import "./home.css";

export const signInRequested = new URLSearchParams(window.location.search).has("sign-in");
const residentSignInHref = workspacePath("resident");
const farmerSignInHref = workspacePath("farmer");

const publicPages: Record<string, ComponentType> = {
  [howItWorksPath]: HowItWorksPage, [aboutPath]: AboutPage, [registerApartmentPath]: RegisterApartmentPage, [joinCommunityPath]: JoinCommunityPage,
};

export function isPublicPath(pathname: string) {
  return pathname === "/" || Object.hasOwn(publicPages, pathname.replace(/\/$/, ""));
}

export default function LandingPage() {
  const Page = publicPages[window.location.pathname.replace(/\/$/, "")] ?? HomePage;
  return <Page />;
}

const nav = [
  { href: "#how-it-works", label: "How It Works" },
  { href: "#for-apartments", label: "For Apartments" },
  { href: "#for-farmers", label: "For Farmers" },
  { href: "#pricing", label: "Pricing" },
  { href: "#contact", label: "Contact" },
];

const steps: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "groupAdd", title: "Join", text: "Select your apartment community or register your society to unlock group-buying access." },
  { icon: "basket", title: "Order", text: "Browse daily harvest lists on our app or WhatsApp and place your order before the cut-off time." },
  { icon: "leaf", title: "We Procure", text: "We aggregate your apartment's orders and procure exact quantities directly from partner farms at dawn." },
  { icon: "truck", title: "Receive", text: "Pick up your labeled, farm-fresh crate at your apartment's designated delivery slot." },
];

type Category = "all" | "vegetables" | "fruits" | "leafy";
const categories: Array<{ id: Category; label: string }> = [
  { id: "all", label: "All Harvest" },
  { id: "vegetables", label: "Vegetables" },
  { id: "fruits", label: "Fruits" },
  { id: "leafy", label: "Leafy Greens" },
];
const produce: Array<{ name: string; origin: string; pack: string; price: string; image: string; alt: string; category: Category }> = [
  { name: "Alphonso Mangoes", origin: "Ratnagiri", pack: "1 kg (4–5 pcs)", price: "₹320/kg", image: "/landing/produce-mango.jpg", alt: "Ripe Alphonso mangoes", category: "fruits" },
  { name: "Tender Bhindi (Okra)", origin: "Hoskote", pack: "500 g pack", price: "₹48/kg", image: "/landing/produce-okra.jpg", alt: "Fresh green okra pods", category: "vegetables" },
  { name: "Farm Tomatoes", origin: "Kolar", pack: "1 kg pack", price: "₹34/kg", image: "/landing/produce-tomato.jpg", alt: "Vine-ripened red tomatoes", category: "vegetables" },
  { name: "Red Pomegranates", origin: "Nashik", pack: "1 kg (3–4 pcs)", price: "₹160/kg", image: "/landing/produce-pomegranate.jpg", alt: "A whole and a halved red pomegranate", category: "fruits" },
];

const faqs = [
  {
    question: "How does Farm2Apartment ensure produce is actually fresh?",
    answer: "We only procure what your apartment community orders. Farmers harvest early in the morning, and our logistics team transports the graded crates directly to your apartment gate the same day.",
  },
  {
    question: "Is there a minimum order value for individual residents?",
    answer: "Because orders are aggregated at the apartment community level, individual residents enjoy low or zero minimum order requirements depending on their society's active schedule.",
  },
  {
    question: "How do I register my apartment if it is not listed yet?",
    answer: "Click \"Register Your Apartment\" above and share your society name, PIN code, and approximate number of flats. Our community onboarding team will coordinate with your RWA or facility manager.",
  },
];

const footerLinks = [
  { href: "#how-it-works", label: "How It Works" },
  { href: aboutPath, label: "About Us" },
  { href: registerApartmentPath, label: "Register Apartment" },
  { href: joinCommunityPath, label: "Join Community" },
  { href: "#for-farmers", label: "Become a Farmer Partner" },
  { href: "#availability-checker", label: "Availability Checker" },
  { href: "#pricing", label: "Pricing & Savings" },
  { href: "#faqs", label: "FAQs" },
  { href: "#contact", label: "Contact & Support" },
  { href: "#privacy", label: "Privacy Policy" },
  { href: "#terms", label: "Terms & Conditions" },
  { href: "#refund", label: "Refund & Cancellation Policy" },
];

function AvailabilityChecker() {
  const [result, setResult] = useState<{ ok: boolean; text: string }>();
  function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const pin = String(new FormData(event.currentTarget).get("pincode")).trim();
    setResult(/^\d{6}$/.test(pin)
      ? { ok: true, text: `Great news! Farm2Apartment serves apartment communities in PIN ${pin}. Register or join your society to view delivery slots.` }
      : { ok: false, text: "Please enter a valid 6-digit Indian PIN code." });
  }
  return (
    <form className="home-checker" id="availability-checker" onSubmit={check} noValidate>
      <label htmlFor="pincode-input">Check delivery availability in your apartment community</label>
      <div className="home-checker-row">
        <span className="home-checker-field">
          <Icon name="pin" size={18} />
          <input id="pincode-input" name="pincode" inputMode="numeric" maxLength={6} autoComplete="postal-code"
            placeholder="Enter 6-digit PIN code (e.g. 560037)" />
        </span>
        <button type="submit">Check Availability</button>
      </div>
      {result && <p role="status" className={result.ok ? "home-checker-ok" : "home-checker-error"}>{result.text}</p>}
    </form>
  );
}

function ProduceShowcase() {
  const [category, setCategory] = useState<Category>("all");
  const [added, setAdded] = useState<Set<string>>(new Set());
  const shown = produce.filter((item) => category === "all" || item.category === category);
  function toggle(name: string) {
    setAdded((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }
  return (
    <section className="hiw-container hiw-section home-produce" aria-labelledby="home-produce-title">
      <div className="home-produce-head">
        <div>
          <p className="hiw-eyebrow">Today's Harvest</p>
          <h2 id="home-produce-title">Seasonal Produce Showcase</h2>
          <p className="home-muted">Traceable farm-origin produce with transparent ₹/kg pricing.</p>
        </div>
        <div className="home-chips" role="group" aria-label="Filter produce">
          {categories.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)}>{label}</button>
          ))}
        </div>
      </div>
      {shown.length === 0 && <p className="home-muted">No leafy greens in today's harvest.</p>}
      <ul className="home-produce-grid">
        {shown.map((item) => (
          <li className="hiw-panel home-produce-card" key={item.name}>
            <div>
              <div className="home-produce-image">
                <img src={item.image} alt={item.alt} loading="lazy" width="1200" height="655" />
                <span>{item.origin}</span>
              </div>
              <h3>{item.name}</h3>
              <p className="home-muted">{item.pack}</p>
            </div>
            <div className="home-produce-foot">
              <strong>{item.price}</strong>
              <button type="button" aria-pressed={added.has(item.name)} aria-label={(added.has(item.name) ? "Remove " : "Add ") + item.name}
                onClick={() => toggle(item.name)}>
                {added.has(item.name) ? "Added ✓" : "+ Add"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HomePage() {
  const online = useOnline();
  const offlineShell = document.documentElement.hasAttribute("data-offline-shell");
  return (
    <div className="landing hiw home">
      <a className="landing-skip" href="#landing-content">Skip to content</a>
      <SiteHeader nav={nav} />

      <main className="landing-main" id="landing-content" tabIndex={-1}>
        {(!online || offlineShell) && (
          <div className="hiw-container connection-notice home-notice" role="status">
            <p>You’re offline. Connect to sign in or submit an order.</p>
            {offlineShell && <a href="/">Check connection</a>}
          </div>
        )}

        <section className="hiw-container home-hero" aria-labelledby="landing-title">
          <div className="home-hero-copy">
            <p className="home-badge"><span aria-hidden="true" />Direct Farm-to-Gate Supply Chain</p>
            <h1 id="landing-title">Farm Fresh. Community Powered.</h1>
            <p className="hiw-lede">Fresh fruits and vegetables, sourced from nearby farmers and delivered to your community.</p>
            <div className="hiw-actions">
              <a className="hiw-button" href={registerApartmentPath}>Register Your Apartment <Icon name="arrow" size={18} /></a>
              <a className="hiw-button hiw-button--outline" href={joinCommunityPath}>Join Your Community</a>
            </div>
            <AvailabilityChecker />
          </div>
          <div className="home-bento">
            <figure className="home-bento-main">
              <img src="/landing/home-farm.jpg" width="1200" height="655" fetchPriority="high"
                alt="A farmer inspecting freshly harvested produce in baskets on a sunlit farm" />
              <figcaption>
                <span className="hiw-eyebrow">Origin</span>
                <strong>Harvested at 5:30 AM from nearby farms</strong>
              </figcaption>
            </figure>
            <div className="home-bento-side">
              <img src="/landing/home-crates.jpg" width="1200" height="655" alt="Seasonal produce arranged in wooden crates" />
              <img src="/landing/home-apartment.jpg" width="1200" height="655" alt="A landscaped apartment community courtyard" />
            </div>
          </div>
        </section>

        <section className="home-band" id="how-it-works" aria-labelledby="landing-process-title">
          <div className="hiw-container">
            <div className="hiw-section-head">
              <p className="hiw-eyebrow">How It Works</p>
              <h2 id="landing-process-title">From nearby farms to your apartment gate in four simple steps</h2>
            </div>
            <ol className="home-steps">
              {steps.map((step, index) => (
                <li className="hiw-panel" key={step.title}>
                  <div className="home-step-top">
                    <span className="home-step-icon"><Icon name={step.icon} size={22} /></span>
                    <span className="home-step-label">STEP {String(index + 1).padStart(2, "0")}</span>
                  </div>
                  <h3>{step.title}</h3>
                  <p className="home-muted">{step.text}</p>
                </li>
              ))}
            </ol>
            <a className="home-more-link" href={howItWorksPath}>See the full process <Icon name="arrow" size={16} /></a>
          </div>
        </section>

        <ProduceShowcase />

        <section className="home-band" id="pricing" aria-label="Community benefits and pricing">
          <div className="hiw-container home-split">
            <section className="hiw-panel home-card-lg" id="for-apartments" aria-labelledby="home-apartments-title">
              <p className="hiw-eyebrow">For Apartments</p>
              <h2 id="home-apartments-title">Community Group-Buying Benefits</h2>
              <p className="home-muted">
                When neighbors order together, everyone wins. Consolidated apartment demand allows us to bypass
                multi-tier mandi markups and deliver fresher produce with fewer delivery vehicles entering your gate.
              </p>
              <div className="home-mini-grid">
                <div>
                  <Icon name="checkCircle" size={22} />
                  <h3>Zero Cold-Storage Delay</h3>
                  <p className="home-muted">Harvested to order, never sitting in warehouses for days.</p>
                </div>
                <div>
                  <Icon name="bag" size={22} />
                  <h3>Reduced Gate Traffic</h3>
                  <p className="home-muted">One scheduled community drop instead of dozens of individual bikes.</p>
                </div>
              </div>
            </section>
            <section className="hiw-panel home-card-lg home-pricing" aria-labelledby="home-pricing-title">
              <div>
                <p className="hiw-eyebrow">Pricing</p>
                <h2 id="home-pricing-title">Transparent Pricing Breakdown</h2>
                <p className="home-muted">
                  Every rupee you pay is accounted for. We publish clear farm-gate rates alongside logistics and sorting
                  costs—no hidden surge fees or inflated MRP stickers.
                </p>
              </div>
              <dl>
                <div><dt>Direct Farmer Payout</dt><dd className="home-strong">Primary Share</dd></div>
                <div><dt>Farm-to-Gate Logistics</dt><dd>Shared by Community</dd></div>
                <div><dt>Quality Sorting &amp; Crates</dt><dd>Included</dd></div>
              </dl>
            </section>
          </div>
        </section>

        <section className="hiw-container hiw-section home-farmers" id="for-farmers" aria-labelledby="home-farmers-title">
          <img src="/landing/home-farmer.jpg" width="1200" height="655" loading="lazy"
            alt="A smiling farmer holding a crate of freshly harvested green vegetables" />
          <div>
            <p className="hiw-eyebrow">For Farmers</p>
            <h2 id="home-farmers-title">Empowering Local Farmers with Predictable Demand</h2>
            <p className="hiw-lede">
              We partner directly with smallholder farmers and FPOs around major Indian cities, eliminating middlemen
              and guaranteeing fair, transparent payouts.
            </p>
            <ul className="home-checks">
              <li><Icon name="checkCircle" size={22} /><div><h3>Confirmed Pre-Harvest Orders</h3><p className="home-muted">Farmers know exact quantities needed before harvesting, reducing post-harvest wastage.</p></div></li>
              <li><Icon name="checkCircle" size={22} /><div><h3>Direct Bank Transfers</h3><p className="home-muted">Timely digital settlements without commission deductions.</p></div></li>
              <li><Icon name="checkCircle" size={22} /><div><h3>Farm-Gate Pickup</h3><p className="home-muted">Our logistics team collects graded crates right from the farm.</p></div></li>
            </ul>
            <a className="hiw-button hiw-button--outline" href={farmerSignInHref}>Become a Farmer Partner <Icon name="arrow" size={18} /></a>
          </div>
        </section>

        <section className="home-band" aria-label="Ways to order">
          <div className="hiw-container home-stack">
            <div className="hiw-panel home-whatsapp">
              <div className="home-whatsapp-copy">
                <span className="home-whatsapp-icon"><Icon name="chat" size={24} /></span>
                <div>
                  <h2>Order Effortlessly on WhatsApp</h2>
                  <p className="home-muted">Prefer quick messaging? Receive your apartment's daily harvest menu on WhatsApp and place your order in under 30 seconds.</p>
                </div>
              </div>
              <a className="hiw-button" href="#whatsapp-order">Start WhatsApp Ordering <Icon name="arrow" size={18} /></a>
            </div>
            <div className="home-split home-split--even">
              <section className="home-register" id="register-apartment" aria-labelledby="home-register-title">
                <div>
                  <p className="hiw-eyebrow">For RWAs &amp; Residents</p>
                  <h2 id="home-register-title">Bring Farm2Apartment to Your Society</h2>
                  <p>Whether you are an RWA committee member or an enthusiastic resident, registering your gated community takes less than 2 minutes.</p>
                </div>
                <div className="hiw-actions">
                  <a className="hiw-button hiw-button--light" href={registerApartmentPath}>Register Your Apartment</a>
                  <a className="hiw-button hiw-button--ghost" href={joinCommunityPath}>Join Existing Community</a>
                </div>
              </section>
              <section className="hiw-panel home-card-lg home-app" aria-labelledby="home-app-title">
                <div>
                  <p className="hiw-eyebrow">Mobile App</p>
                  <h2 id="home-app-title">Track Harvests &amp; Manage Subscriptions</h2>
                  <p className="home-muted">Download the Farm2Apartment app to view farm-origin details, schedule recurring deliveries, and get instant gate-arrival alerts.</p>
                </div>
                <div className="hiw-actions">
                  <a className="home-store" href="#app-store"><Icon name="phone" size={18} />App Store</a>
                  <a className="home-store" href="#play-store"><Icon name="android" size={18} />Google Play</a>
                </div>
              </section>
            </div>
          </div>
        </section>

        <section className="home-faqs hiw-section" id="faqs" aria-labelledby="home-faqs-title">
          <div className="hiw-section-head hiw-section-head--center">
            <p className="hiw-eyebrow">FAQs</p>
            <h2 id="home-faqs-title">Frequently Asked Questions</h2>
          </div>
          {faqs.map((faq, index) => (
            <details className="hiw-panel" key={faq.question} open={index === 0}>
              <summary>{faq.question}<Icon name="expand" size={22} /></summary>
              <p className="home-muted">{faq.answer}</p>
            </details>
          ))}
        </section>
      </main>

      <footer className="hiw-footer home-footer" id="contact">
        <div className="hiw-container">
          <div className="hiw-footer-grid home-footer-grid">
            <div>
              <a className="hiw-brand" href="/">Farm2Apartment</a>
              <p>Connecting nearby Indian farms with modern gated communities for transparent, farm-fresh daily produce.</p>
            </div>
            <nav aria-label="Footer">
              {footerLinks.map(({ href, label }) => <a key={label} href={href}>{label}</a>)}
            </nav>
          </div>
          <p className="hiw-copyright">© 2025 Farm2Apartment. All rights reserved. | Support: +91 80 4568 9000 | support@farm2apartment.in</p>
        </div>
      </footer>
    </div>
  );
}
