import Logo from "../brand/Logo";
import { isCurrent, siteFooter, supportEmail } from "./siteLinks";
import { pilotLocation } from "./location";

/** Public site footer, identical on every public page. */
export default function SiteFooter() {
  return (
    <footer className="hiw-footer site-footer" id="contact">
      <div className="hiw-container">
        <div className="hiw-footer-grid site-footer-grid">
          <div>
            <Logo />
            <p>Connecting local farms to apartment communities in {pilotLocation}.</p>
          </div>
          {siteFooter.map((group) => (
            <nav aria-label={group.title} key={group.title}>
              <h2>{group.title}</h2>
              {group.links.map(({ href, label }) => (
                <a key={label} href={href} aria-current={isCurrent(href) ? "page" : undefined}>{label}</a>
              ))}
            </nav>
          ))}
        </div>
        <p className="hiw-copyright">© 2025 Farm2Apartment. All rights reserved. | Support: <a href={"mailto:" + supportEmail}>{supportEmail}</a></p>
      </div>
    </footer>
  );
}
