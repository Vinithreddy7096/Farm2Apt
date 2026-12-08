import { workspacePath } from "../workspace/routes";
import { Icon, type IconName } from "./icons";
import "./landing.css";
import "./howItWorks.css";

export const howItWorksPath = "/how-it-works";
const residentSignInHref = workspacePath("resident");

const steps: Array<{ icon: IconName; title: string; text: string; footIcon: IconName; foot: string }> = [
  {
    icon: "apartment", title: "Apartment registers and families enroll",
    text: "Your RWA or community champion registers the apartment complex. Once approved, residents receive a dedicated community invite link to enroll their household.",
    footIcon: "checkCircle", foot: "Zero setup cost for RWAs",
  },
  {
    icon: "cart", title: "Families place individual orders",
    text: "Each family browses seasonal harvests, selects exact quantities in their own private cart, and pays individually before the weekly or bi-weekly cutoff.",
    footIcon: "receipt", foot: "Individual orders and payments",
  },
  {
    icon: "leaf", title: "Demand aggregation and 50 km procurement",
    text: "Farm2Apartment aggregates all apartment orders into bulk harvest indents and procures directly from verified partner farmers within a 50 km radius.",
    footIcon: "pin", foot: "Harvested to order",
  },
];

const benefits = [
  {
    icon: "family" as const, title: "For residents",
    points: [
      "Produce from farms within 50 km, harvested close to delivery.",
      "Transparent farm-origin tags and standardized hub quality checks.",
      "Community-scale pricing on shared orders.",
    ],
  },
  {
    icon: "apartment" as const, title: "For RWAs",
    points: [
      "One scheduled delivery instead of dozens of daily rider entries.",
      "Individual billing and resident support handled by Farm2Apartment.",
      "A coordinator view for collection slots and handoffs.",
    ],
  },
  {
    icon: "leaf" as const, title: "For farmers",
    points: [
      "Demand known before harvest, reducing market-yard uncertainty.",
      "Transparent farm-gate pricing with digital settlement records.",
      "Hub receiving and standardized crate logistics handled for you.",
    ],
  },
];

const nav = [
  { href: howItWorksPath, label: "How it works", current: true },
  { href: "/#for-apartments", label: "For apartments" },
  { href: "/#for-farmers", label: "For farmers" },
];

export default function HowItWorksPage() {
  return (
    <div className="landing hiw">
      <a className="landing-skip" href="#hiw-content">Skip to content</a>
      <header className="hiw-header">
        <div className="hiw-container hiw-header-row">
          <a className="hiw-brand" href="/">
            <img src="/icon.svg" alt="" width="32" height="32" />
            Farm2Apartment
          </a>
          <nav className="hiw-nav" aria-label="Explore Farm2Apartment">
            {nav.map(({ href, label, current }) => (
              <a key={href} href={href} aria-current={current ? "page" : undefined}>{label}</a>
            ))}
          </nav>
          <nav aria-label="Account">
            <a className="hiw-button hiw-button--small" href={residentSignInHref}>Sign in</a>
          </nav>
        </div>
      </header>

      <main id="hiw-content" tabIndex={-1}>
        <section className="hiw-container hiw-hero" aria-labelledby="hiw-title">
          <div className="hiw-hero-copy">
            <p className="hiw-badge"><Icon name="checkCircle" size={16} />Managed farm-to-community commerce</p>
            <h1 id="hiw-title">One unified supply chain from 50 km farms to your apartment gate.</h1>
            <p className="hiw-lede">
              Farm2Apartment operates as the sole commercial intermediary. We aggregate individual family orders,
              procure directly from verified local farmers, inspect quality at collection hubs, and deliver on a
              predictable community schedule.
            </p>
            <div className="hiw-actions">
              <a className="hiw-button" href="/register-apartment">Register your apartment <Icon name="arrow" size={18} /></a>
              <a className="hiw-button hiw-button--outline" href="/join-community">Join your community</a>
            </div>
          </div>
          <figure className="hiw-hero-card">
            <img src="/landing/hub.jpg" width="1408" height="768" fetchPriority="high"
              alt="Workers packing fresh greens into green crates at a bright collection hub" />
            <dl className="hiw-stats">
              <div><dt>Sourcing radius</dt><dd>50 km</dd></div>
              <div><dt>Commercial intermediary</dt><dd>One</dd></div>
              <div><dt>Delivery</dt><dd>Scheduled</dd></div>
            </dl>
          </figure>
        </section>

        <section className="hiw-container" aria-labelledby="hiw-advantage-title">
          <div className="hiw-panel hiw-advantage">
            <div>
              <p className="hiw-eyebrow">The managed commerce advantage</p>
              <h2 id="hiw-advantage-title">Why a single commercial intermediary matters</h2>
              <p>
                Unlike open marketplaces where quality, pricing, and logistics vary by seller, Farm2Apartment owns the
                end-to-end commercial relationship. We set transparent farm-gate prices, enforce standardized grading at
                our hubs, and run a scheduled apartment delivery.
              </p>
            </div>
            <ul className="hiw-pills">
              <li><Icon name="shield" />Single point of accountability</li>
              <li><Icon name="payments" />Direct farmer settlements</li>
            </ul>
          </div>
        </section>

        <section className="hiw-container hiw-section" aria-labelledby="hiw-steps-title">
          <div className="hiw-section-head">
            <p className="hiw-eyebrow">Step-by-step operations</p>
            <h2 id="hiw-steps-title">How Farm2Apartment works</h2>
            <p>A predictable five-stage cycle designed for urban apartment communities and local farming networks.</p>
          </div>
          <ol className="hiw-steps">
            {steps.map((step, index) => (
              <li className="hiw-panel hiw-step" key={step.title}>
                <div className="hiw-step-top">
                  <span className="hiw-step-number">{String(index + 1).padStart(2, "0")}</span>
                  <Icon name={step.icon} size={26} />
                </div>
                <h3>{step.title}</h3>
                <p>{step.text}</p>
                <p className="hiw-step-foot"><Icon name={step.footIcon} size={18} />{step.foot}</p>
              </li>
            ))}
            <li className="hiw-panel hiw-step hiw-step--wide">
              <div>
                <div className="hiw-step-top hiw-step-top--start">
                  <span className="hiw-step-number">04</span>
                  <Icon name="shield" size={26} />
                </div>
                <h3>Quality inspection and hygienic packing at hubs</h3>
                <p>
                  Produce arrives at our regional collection hubs where trained quality specialists grade every batch,
                  reject damaged items, and pack each family’s order into labeled, hygienic, food-grade crates.
                </p>
                <ul className="hiw-tags">
                  <li>Multi-point QC</li>
                  <li>Tamper-evident seals</li>
                  <li>Batch traceability</li>
                </ul>
              </div>
              <img src="/landing/inspection.jpg" width="1200" height="655" loading="lazy"
                alt="A quality specialist inspecting fresh produce in crates at a packing hub" />
            </li>
            <li className="hiw-panel hiw-step">
              <div className="hiw-step-top">
                <span className="hiw-step-number">05</span>
                <Icon name="truck" size={26} />
              </div>
              <h3>Scheduled community delivery</h3>
              <p>
                Consolidated deliveries arrive at your apartment’s designated drop-off point or tower lobby during your
                community’s fixed time slot, without daily gate traffic.
              </p>
              <p className="hiw-step-foot"><Icon name="clock" size={18} />A fixed community collection window</p>
            </li>
          </ol>
        </section>

        <section className="hiw-container hiw-section" aria-labelledby="hiw-benefits-title">
          <div className="hiw-section-head hiw-section-head--center">
            <p className="hiw-eyebrow">Built for every stakeholder</p>
            <h2 id="hiw-benefits-title">Role-specific benefits</h2>
            <p>Aligned incentives that deliver fresher food for families, simpler operations for RWAs, and fairer margins for farmers.</p>
          </div>
          <div className="hiw-benefits">
            {benefits.map((benefit) => (
              <section className="hiw-panel hiw-benefit" key={benefit.title} aria-label={benefit.title}>
                <span className="hiw-benefit-icon"><Icon name={benefit.icon} size={26} /></span>
                <h3>{benefit.title}</h3>
                <ul>
                  {benefit.points.map((point) => <li key={point}><Icon name="check" />{point}</li>)}
                </ul>
              </section>
            ))}
          </div>
        </section>

        <section className="hiw-container hiw-section" id="hiw-cta" aria-labelledby="hiw-cta-title">
          <div className="hiw-cta">
            <div>
              <h2 id="hiw-cta-title">Ready to bring Farm2Apartment to your community?</h2>
              <p>Register your apartment complex as an RWA or join an existing community to start ordering fresh, traceable produce.</p>
            </div>
            <div className="hiw-actions">
              <a className="hiw-button hiw-button--light" href="/register-apartment">Register your apartment</a>
              <a className="hiw-button hiw-button--ghost" href="/join-community">Join your community</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="hiw-footer">
        <div className="hiw-container">
          <div className="hiw-footer-grid">
            <div>
              <a className="hiw-brand" href="/">
                <img src="/icon.svg" alt="" width="28" height="28" loading="lazy" />
                Farm2Apartment
              </a>
              <p>Managed farm-to-community commerce connecting urban apartment residents with verified local farmers within 50 km.</p>
            </div>
            <nav aria-label="Platform">
              <h2>Platform</h2>
              <a href={howItWorksPath} aria-current="page">How it works</a>
              <a href="/#for-apartments">For apartments</a>
              <a href="/#for-farmers">For farmers</a>
            </nav>
            <nav aria-label="Get started">
              <h2>Get started</h2>
              <a href={residentSignInHref}>Resident sign-in</a>
              <a href={workspacePath("farmer")}>Supplier workspace</a>
            </nav>
          </div>
          <p className="hiw-copyright">© {new Date().getFullYear()} Farm2Apartment. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
