import { workspacePath } from "../workspace/routes";
import { howItWorksPath } from "./HowItWorksPage";
import { registerApartmentPath } from "./RegisterApartmentPage";
import { Icon, type IconName } from "./icons";
import SiteHeader from "./SiteHeader";
import "./landing.css";
import "./howItWorks.css";
import "./home.css";
import "./about.css";

export const aboutPath = "/about";
const residentSignInHref = workspacePath("resident");
const farmerSignInHref = workspacePath("farmer");

const nav = [
  { href: howItWorksPath, label: "How It Works" },
  { href: registerApartmentPath, label: "For Apartments" },
  { href: "/#for-farmers", label: "For Farmers" },
  { href: "/#pricing", label: "Pricing" },
  { href: "#contact", label: "Contact" },
];

const metrics = [
  { value: "50 km", label: "Local Sourcing Radius", note: "Hyper-local harvests around every city cluster" },
  { value: "24 hrs", label: "Harvest-to-Apartment", note: "Picked at dawn, delivered by next morning" },
  { value: "100%", label: "Timely Farmer Payouts", note: "Direct digital settlements within 48 hours" },
  { value: "120+", label: "Apartment Communities", note: "Trusted by RWAs across Bengaluru & Pune" },
];

const pillars: Array<{ icon: IconName; title: string; text: string; foot: string; footIcon: IconName }> = [
  {
    icon: "radar", title: "50 km Radius Local Sourcing",
    text: "We partner exclusively with smallholder farms located within a 50 km perimeter of each urban cluster. Shorter transit distances mean fewer food miles, lower spoilage, and produce harvested at peak ripeness.",
    foot: "Hyper-local farm clusters", footIcon: "pin",
  },
  {
    icon: "factCheck", title: "Strict Quality Control at Collection Hubs",
    text: "Every harvest batch is weighed, graded, and inspected at our regional collection hubs. Our quality teams check for moisture, blemishes, and residue compliance before packing into sanitized, breathable crates.",
    foot: "3-stage hub inspection", footIcon: "shield",
  },
  {
    icon: "payments", title: "Fair & Timely Farmer Settlements",
    text: "Farmers receive transparent, pre-agreed rates with zero hidden mandi commissions. Digital receipts are generated at hub intake, and direct bank settlements are completed within 24 to 48 hours.",
    foot: "Direct bank transfers in 48h", footIcon: "bank",
  },
  {
    icon: "apartment", title: "Convenient Community Delivery",
    text: "By aggregating orders per apartment complex, we eliminate scattered single-home plastic packaging. Crates arrive in scheduled morning slots at designated tower lobbies or community collection points.",
    foot: "Scheduled RWA gate drops", footIcon: "truck",
  },
];

const footerGroups = [
  {
    title: "Platform",
    links: [
      { href: howItWorksPath, label: "How It Works" },
      { href: aboutPath, label: "About Us", current: true },
      { href: "/#availability-checker", label: "Availability Checker" },
      { href: "/#pricing", label: "Pricing & Savings" },
    ],
  },
  {
    title: "Partners",
    links: [
      { href: registerApartmentPath, label: "Register Apartment" },
      { href: "/join-community", label: "Join Community" },
      { href: farmerSignInHref, label: "Become a Farmer Partner" },
      { href: "/#faqs", label: "FAQs" },
    ],
  },
  {
    title: "Support & Legal",
    links: [
      { href: "#contact", label: "Contact & Support" },
      { href: "#privacy", label: "Privacy Policy" },
      { href: "#terms", label: "Terms & Conditions" },
      { href: "#refund", label: "Refund & Cancellation Policy" },
    ],
  },
];

export default function AboutPage() {
  return (
    <div className="landing hiw home about">
      <a className="landing-skip" href="#about-content">Skip to content</a>
      <SiteHeader nav={nav} />

      <main id="about-content" tabIndex={-1}>
        <section className="hiw-container about-hero" aria-labelledby="about-title">
          <div className="about-hero-copy">
            <p className="about-badge"><Icon name="checkCircle" size={16} />About Farm2Apartment</p>
            <h1 id="about-title">Rebuilding trust between Indian farms and urban apartment tables.</h1>
            <p className="hiw-lede">
              We operate a transparent, managed agricultural supply chain that connects smallholder farmers within 50 km
              directly to urban residential communities—ensuring fair farmer settlements, strict hub quality control, and
              reliable doorstep delivery.
            </p>
            <div className="hiw-actions">
              <a className="hiw-button" href="#pillars">Explore Our Model <Icon name="arrowDown" size={18} /></a>
              <a className="hiw-button hiw-button--outline" href="#cta">Partner With Us</a>
            </div>
          </div>
          <figure className="about-hero-image">
            <img src="/landing/about-hub.jpg" width="1408" height="768" fetchPriority="high"
              alt="Fresh okra, tomatoes and leafy greens packed in green crates at a sunlit collection hub" />
            <figcaption>
              <div>
                <span>DIRECT FARM-TO-COMMUNITY</span>
                <strong>Zero middlemen. Full batch traceability.</strong>
              </div>
              <Icon name="truck" size={30} />
            </figcaption>
          </figure>
        </section>

        <section className="about-metrics" aria-label="Impact">
          <dl className="hiw-container">
            {metrics.map((metric) => (
              <div key={metric.label}>
                <dd>{metric.value}</dd>
                <dt>{metric.label}</dt>
                <dd className="about-metric-note">{metric.note}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="hiw-container about-pillars" id="pillars" aria-labelledby="about-pillars-title">
          <div className="hiw-section-head">
            <p className="hiw-eyebrow">Our Operational Pillars</p>
            <h2 id="about-pillars-title">A managed supply chain built for clarity and fairness.</h2>
            <p>
              Every crate that reaches your apartment gate passes through four disciplined stages—engineered to protect
              farmer livelihoods and guarantee kitchen-ready freshness.
            </p>
          </div>
          <div className="about-pillar-grid">
            {pillars.map((pillar, index) => (
              <article className="hiw-panel about-pillar" key={pillar.title}>
                <div>
                  <span className="about-pillar-icon"><Icon name={pillar.icon} size={24} /></span>
                  <p className="about-pillar-label">PILLAR {String(index + 1).padStart(2, "0")}</p>
                  <h3>{pillar.title}</h3>
                  <p className="home-muted">{pillar.text}</p>
                </div>
                <p className="about-pillar-foot"><span>{pillar.foot}</span><Icon name={pillar.footIcon} size={18} /></p>
              </article>
            ))}
          </div>
        </section>

        <section className="about-story" aria-labelledby="about-story-title">
          <div className="hiw-container about-story-grid">
            <img src="/landing/about-inspection.jpg" width="1376" height="768" loading="lazy"
              alt="A farmer and a quality specialist inspecting fresh greens together at a collection hub" />
            <div>
              <p className="hiw-eyebrow">Why We Built This</p>
              <h2 id="about-story-title">Designed for both resident convenience and operational accountability.</h2>
              <p className="hiw-lede">
                Traditional urban produce passes through four to six intermediaries, losing freshness at every transfer
                while farmers wait weeks for payment. Farm2Apartment replaces that fragmented chain with a single,
                accountable system.
              </p>
              <div className="about-audiences">
                <div className="hiw-panel">
                  <h3>For Residents &amp; RWAs</h3>
                  <p className="home-muted">Predictable morning slots, farm-origin labels on every pack, and zero-plastic crate returns.</p>
                </div>
                <div className="hiw-panel">
                  <h3>For Farmer Partners</h3>
                  <p className="home-muted">Guaranteed demand visibility, digital weighbridge receipts, and fair, on-time payouts.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="hiw-container hiw-section" id="cta" aria-labelledby="about-cta-title">
          <div className="hiw-cta about-cta">
            <div>
              <h2 id="about-cta-title">Bring Farm2Apartment to your community.</h2>
              <p>Whether you manage an apartment association looking for fresher produce or you are a farmer within 50 km of our hubs, we would love to partner with you.</p>
            </div>
            <div className="hiw-actions">
              <a className="hiw-button hiw-button--light" href={registerApartmentPath}>Register Apartment</a>
              <a className="hiw-button hiw-button--ghost" href={farmerSignInHref}>Become a Farmer Partner</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="hiw-footer" id="contact">
        <div className="hiw-container">
          <div className="hiw-footer-grid about-footer-grid">
            <div>
              <a className="hiw-brand" href="/">
                <span className="home-brand-mark"><Icon name="leaf" size={16} /></span>
                Farm2Apartment
              </a>
              <p>Transparent, managed agricultural supply chain connecting local Indian farms directly to urban apartment communities.</p>
            </div>
            {footerGroups.map((group) => (
              <nav aria-label={group.title} key={group.title}>
                <h2>{group.title}</h2>
                {group.links.map(({ href, label, current }) => (
                  <a key={label} href={href} aria-current={current ? "page" : undefined}>{label}</a>
                ))}
              </nav>
            ))}
          </div>
          <p className="hiw-copyright">© 2025 Farm2Apartment. All rights reserved. | Support: +91 80 4568 9000 | support@farm2apartment.in</p>
        </div>
      </footer>
    </div>
  );
}
