import useOnline from "../checkout/useOnline";
import { workspacePath } from "../workspace/routes";
import "./landing.css";

export const signInRequested = new URLSearchParams(window.location.search).has("sign-in");
const residentSignInHref = workspacePath("resident");

const steps = [
  { title: "Join your community", description: "Take part through a participating apartment community." },
  { title: "Choose seasonal produce", description: "The pilot is designed around produce that nearby farms have available." },
  { title: "We source from farms", description: "The procurement team reviews supplier offers and coordinates receiving." },
  { title: "Collect at your apartment", description: "The plan is to bring neighbours’ orders together for one community pickup." },
];

const sections = [
  { href: "#how-it-works", label: "How it works" },
  { href: "#for-apartments", label: "For apartments" },
  { href: "#for-farmers", label: "For farmers" },
];

export default function LandingPage() {
  const online = useOnline();
  const offlineShell = document.documentElement.hasAttribute("data-offline-shell");
  return (
    <div className="landing">
      <a className="landing-skip" href="#landing-content">Skip to content</a>
      <header className="landing-header">
        <div className="landing-container landing-header-row">
          <a className="landing-brand" href="/">
            <img src="/icon.svg" alt="" width="40" height="40" />
            Farm2Apartment
          </a>
          <nav className="landing-nav" aria-label="Explore Farm2Apartment">
            {sections.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
          </nav>
          <nav aria-label="Account">
            <a className="landing-button landing-button--outline" href={residentSignInHref}>Sign in</a>
          </nav>
        </div>
      </header>

      <main className="landing-main" id="landing-content" tabIndex={-1}>
        {(!online || offlineShell) && (
          <div className="landing-container connection-notice" role="status">
            <p>You’re offline. Connect to sign in or submit an order.</p>
            {offlineShell && <a href="/">Check connection</a>}
          </div>
        )}
        <section className="landing-container landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-copy">
            <h1 id="landing-title">Farm fresh. <span>Community powered.</span></h1>
            <p>Farm2Apartment is a pilot that connects nearby growers with apartment communities for shared orders of seasonal fruits and vegetables.</p>
            <div className="landing-actions">
              <a className="landing-button" href={residentSignInHref}>Resident sign-in <span aria-hidden="true">→</span></a>
              <a className="landing-text-link" href="#how-it-works">How it works <span aria-hidden="true">↓</span></a>
            </div>
          </div>
          <div className="landing-photos">
            <figure className="landing-photo landing-photo--farm">
              <img src="/landing/farm.jpg" alt="A farmer harvesting vegetables in a sunlit field" fetchPriority="high" />
              <figcaption>Grown by nearby farmers</figcaption>
            </figure>
            <figure className="landing-photo landing-photo--produce">
              <img src="/landing/produce.jpg" alt="Wooden crates filled with seasonal fruits and vegetables" />
              <figcaption>Seasonal produce</figcaption>
            </figure>
            <figure className="landing-photo landing-photo--community">
              <img src="/landing/community.jpg" alt="A landscaped apartment courtyard with a produce collection point" />
              <figcaption>Community pickup</figcaption>
            </figure>
          </div>
        </section>

        <section className="landing-process" id="how-it-works" aria-labelledby="landing-process-title">
          <div className="landing-container">
            <h2 id="landing-process-title">From nearby farms to your apartment</h2>
            <ol className="landing-steps">
              {steps.map(({ title, description }) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <div className="landing-container landing-audiences">
          <section className="landing-apartments" id="for-apartments" aria-labelledby="landing-apartments-title">
            <div>
              <p className="landing-section-label">For apartments</p>
              <h2 id="landing-apartments-title">One pickup for the whole community</h2>
              <p>Shared orders let neighbours collect seasonal produce at a designated spot in their own apartment community.</p>
            </div>
          </section>
          <section className="landing-farmers" id="for-farmers" aria-labelledby="landing-farmers-title">
            <img src="/landing/farmer.jpg" alt="A farmer holding a crate of harvested greens" loading="lazy" />
            <div>
              <p className="landing-section-label">For farmers</p>
              <h2 id="landing-farmers-title">Plan around what’s ready to harvest</h2>
              <p>Use the supplier workspace to keep your profile up to date and share what you can supply with the procurement team.</p>
              <a className="landing-text-link" href={workspacePath("farmer")}>Open the supplier workspace <span aria-hidden="true">→</span></a>
            </div>
          </section>
        </div>
      </main>

      <footer className="landing-footer">
        <div className="landing-container">
          <a className="landing-brand" href="/">
            <img src="/icon.svg" alt="" width="34" height="34" loading="lazy" />
            Farm2Apartment
          </a>
          <nav aria-label="Footer">
            {sections.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
          </nav>
        </div>
      </footer>
    </div>
  );
}
