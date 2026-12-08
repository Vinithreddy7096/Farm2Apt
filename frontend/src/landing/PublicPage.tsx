import type { ReactNode } from "react";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import "./resources.css";

export default function PublicPage({ children }: { children: ReactNode }) {
  return (
    <div className="landing hiw home resources">
      <a className="landing-skip" href="#public-content">Skip to content</a>
      <SiteHeader />
      <main id="public-content" tabIndex={-1}>{children}</main>
      <SiteFooter />
    </div>
  );
}
