import { workspacePath } from "../workspace/routes";

export interface SiteLink {
  href: string;
  label: string;
}

/** Primary navigation, identical on every public page. */
export const siteNav: SiteLink[] = [
  { href: "/how-it-works", label: "How It Works" },
  { href: "/register-apartment", label: "For Apartments" },
  { href: "/#for-farmers", label: "For Farmers" },
  { href: "/#pricing", label: "Pricing" },
  { href: "#contact", label: "Contact" },
];

/** Footer columns, identical on every public page. */
export const siteFooter: Array<{ title: string; links: SiteLink[] }> = [
  {
    title: "Platform",
    links: [
      { href: "/how-it-works", label: "How It Works" },
      { href: "/about", label: "About Us" },
      { href: "/#availability-checker", label: "Availability Checker" },
      { href: "/#pricing", label: "Pricing & Savings" },
    ],
  },
  {
    title: "Partners",
    links: [
      { href: "/register-apartment", label: "Register Apartment" },
      { href: "/join-community", label: "Join Community" },
      { href: workspacePath("farmer"), label: "Become a Farmer Partner" },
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

/** Pages that belong under a nav item without being its link target. */
const navSections: Record<string, string> = { "/join-community": "/register-apartment" };

export function isCurrent(href: string) {
  const path = window.location.pathname.replace(/\/$/, "") || "/";
  return href === path || navSections[path] === href;
}
