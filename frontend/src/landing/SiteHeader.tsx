import { useState } from "react";
import { workspacePath } from "../workspace/routes";
import { Icon } from "./icons";
import { isCurrent, siteNav } from "./siteLinks";

/** Public site header with a collapsible menu on narrow screens. */
export default function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="hiw-header">
      <div className="hiw-container hiw-header-row">
        <a className="hiw-brand" href="/">
          <span className="home-brand-mark"><Icon name="leaf" size={18} /></span>
          Farm2Apartment
        </a>
        <nav className="hiw-nav" aria-label="Explore Farm2Apartment">
          {siteNav.map(({ href, label }) => (
            <a key={href} href={href} aria-current={isCurrent(href) ? "page" : undefined}>{label}</a>
          ))}
        </nav>
        <div className="home-header-actions">
          <nav aria-label="Account">
            <a className="hiw-button hiw-button--small" href={workspacePath("resident")}>Login</a>
          </nav>
          <button type="button" className="home-menu-button" aria-label="Toggle menu" aria-expanded={menuOpen}
            aria-controls="site-mobile-menu" onClick={() => setMenuOpen((open) => !open)}>
            <Icon name="menu" size={22} />
          </button>
        </div>
      </div>
      {menuOpen && (
        <nav className="home-mobile-menu" id="site-mobile-menu" aria-label="Menu">
          {siteNav.map(({ href, label }) => <a key={href} href={href} onClick={() => setMenuOpen(false)}>{label}</a>)}
        </nav>
      )}
    </header>
  );
}
