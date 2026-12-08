import { Icon } from "./icons";
import { isCurrent, siteFooter } from "./siteLinks";

/** Public site footer, identical on every public page. */
export default function SiteFooter() {
  return (
    <footer className="hiw-footer site-footer" id="contact">
      <div className="hiw-container">
        <div className="hiw-footer-grid site-footer-grid">
          <div>
            <a className="hiw-brand" href="/">
              <span className="home-brand-mark"><Icon name="leaf" size={16} /></span>
              Farm2Apartment
            </a>
            <p>Transparent, managed agricultural supply chain connecting local Indian farms directly to urban apartment communities.</p>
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
        <p className="hiw-copyright">© 2025 Farm2Apartment. All rights reserved. | Support: +91 80 4568 9000 | support@farm2apartment.in</p>
      </div>
    </footer>
  );
}
