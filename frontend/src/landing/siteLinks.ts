export const publicRoutes = {
  farmer: "/farmer-partner",
  availability: "/check-availability",
  pricing: "/pricing",
  faq: "/faq",
  contact: "/contact",
  privacy: "/privacy-policy",
  terms: "/terms-and-conditions",
  refunds: "/refund-and-cancellation-policy",
};

export const supportEmail = "support@farm2apartment.in";

export interface SiteLink {
  href: string;
  label: string;
}

/** Primary navigation, identical on every public page. */
export const siteNav: SiteLink[] = [
  { href: "/how-it-works", label: "How It Works" },
  { href: "/register-apartment", label: "For Apartments" },
  { href: publicRoutes.farmer, label: "For Farmers" },
  { href: publicRoutes.pricing, label: "Pricing" },
  { href: publicRoutes.contact, label: "Contact" },
];

/** Footer columns, identical on every public page. */
export const siteFooter: Array<{ title: string; links: SiteLink[] }> = [
  {
    title: "Platform",
    links: [
      { href: "/how-it-works", label: "How It Works" },
      { href: "/about", label: "About Us" },
      { href: publicRoutes.availability, label: "Availability Checker" },
      { href: publicRoutes.pricing, label: "Pricing & Savings" },
    ],
  },
  {
    title: "Partners",
    links: [
      { href: "/register-apartment", label: "Register Apartment" },
      { href: "/join-community", label: "Join Community" },
      { href: publicRoutes.farmer, label: "Become a Farmer Partner" },
      { href: publicRoutes.faq, label: "FAQs" },
    ],
  },
  {
    title: "Support & Legal",
    links: [
      { href: publicRoutes.contact, label: "Contact & Support" },
      { href: publicRoutes.privacy, label: "Privacy Policy" },
      { href: publicRoutes.terms, label: "Terms & Conditions" },
      { href: publicRoutes.refunds, label: "Refund & Cancellation Policy" },
    ],
  },
];

/** Pages that belong under a nav item without being its link target. */
const navSections: Record<string, string> = { "/join-community": "/register-apartment" };

export function isCurrent(href: string) {
  const path = window.location.pathname.replace(/\/$/, "") || "/";
  return href === path || navSections[path] === href;
}
