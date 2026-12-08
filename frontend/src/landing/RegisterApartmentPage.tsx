import { useRef, useState, type FormEvent } from "react";
import { csrfToken } from "../api/session";
import { workspacePath } from "../workspace/routes";
import { howItWorksPath } from "./HowItWorksPage";
import { Icon, type IconName } from "./icons";
import SiteHeader from "./SiteHeader";
import "./landing.css";
import "./howItWorks.css";
import "./home.css";
import "./register.css";

export const registerApartmentPath = "/register-apartment";
const aboutPath = "/about";

const nav = [
  { href: howItWorksPath, label: "How It Works" },
  { href: registerApartmentPath, label: "For Apartments", current: true },
  { href: "/#for-farmers", label: "For Farmers" },
  { href: "/#pricing", label: "Pricing" },
  { href: "#contact", label: "Contact" },
];

const benefits: Array<{ icon: IconName; title: string; text: string }> = [
  { icon: "truck", title: "Scheduled Deliveries", text: "Predictable morning drop-offs on your society's preferred days, organized by tower and flat number for effortless gate-to-door distribution." },
  { icon: "payments", title: "Zero Setup Fee", text: "Completely free onboarding for your RWA. No infrastructure investment, no minimum order commitments, and transparent pricing for residents." },
  { icon: "support", title: "Dedicated Community Support", text: "A dedicated account manager coordinates directly with your facility team, handles resident queries, and manages crate logistics." },
];

const stats = [
  { value: "450+", label: "Partner RWAs" },
  { value: "18k+", label: "Active Families" },
  { value: "24h", label: "Farm-to-Gate" },
];

const cities = ["Bengaluru", "Mumbai", "Pune", "Hyderabad", "Delhi NCR", "Chennai", "Other"];
const days = [
  { value: "mon", label: "Mon" }, { value: "tue", label: "Tue" }, { value: "wed", label: "Wed" },
  { value: "thu", label: "Thu" }, { value: "fri", label: "Fri" }, { value: "sat", label: "Sat" }, { value: "sun", label: "Sun" },
];

const footerLinks = [
  { href: howItWorksPath, label: "How It Works" },
  { href: aboutPath, label: "About Us" },
  { href: registerApartmentPath, label: "Register Apartment", current: true },
  { href: "/join-community", label: "Join Community" },
  { href: workspacePath("farmer"), label: "Become a Farmer Partner" },
  { href: "/#availability-checker", label: "Availability Checker" },
  { href: "/#pricing", label: "Pricing & Savings" },
  { href: "/#faqs", label: "FAQs" },
  { href: "#contact", label: "Contact & Support" },
  { href: "#privacy", label: "Privacy Policy" },
  { href: "#terms", label: "Terms & Conditions" },
  { href: "#refund", label: "Refund & Cancellation Policy" },
];

type Field = "society_name" | "city" | "pin_code" | "total_flats" | "contact_name" | "mobile_number" | "email" | "delivery_days";
type Errors = Partial<Record<Field, string>>;

function validate(values: Record<Field, string>, chosenDays: string[]): Errors {
  const errors: Errors = {};
  if (!values.society_name.trim()) errors.society_name = "Enter your apartment or society name.";
  if (!values.city) errors.city = "Choose a city.";
  if (!/^[1-9][0-9]{5}$/.test(values.pin_code.trim())) errors.pin_code = "Enter a valid 6-digit PIN code.";
  const flats = Number(values.total_flats);
  if (!Number.isInteger(flats) || flats < 10) errors.total_flats = "Enter at least 10 flats.";
  if (!values.contact_name.trim()) errors.contact_name = "Enter the RWA contact's name.";
  if (!/^[6-9][0-9]{9}$/.test(values.mobile_number.replace(/\s/g, ""))) errors.mobile_number = "Enter a 10-digit Indian mobile number.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) errors.email = "Enter a valid email address.";
  if (chosenDays.length < 2) errors.delivery_days = "Select 2 or more delivery days.";
  return errors;
}

function RegistrationForm() {
  const [chosenDays, setChosenDays] = useState<string[]>(["tue", "fri"]);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<string>();
  const requestKey = useRef<string>(undefined);
  const form = useRef<HTMLFormElement>(null);

  function toggleDay(day: string) {
    setChosenDays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day]);
    requestKey.current = undefined;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(
      (["society_name", "city", "pin_code", "total_flats", "contact_name", "mobile_number", "email"] as const)
        .map((name) => [name, String(data.get(name) ?? "")]),
    ) as Record<Field, string>;
    const found = validate(values, chosenDays);
    setErrors(found);
    setFailure("");
    if (Object.keys(found).length) return;
    // Reuse the key for retries of the same details so a lost response cannot create a second registration.
    requestKey.current ??= crypto.randomUUID();
    setBusy(true);
    try {
      const response = await fetch("/api/v1/apartment-registrations/", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({
          request_key: requestKey.current,
          society_name: values.society_name.trim(),
          city: values.city,
          pin_code: values.pin_code.trim(),
          total_flats: Number(values.total_flats),
          contact_name: values.contact_name.trim(),
          mobile_number: values.mobile_number.replace(/\s/g, ""),
          email: values.email.trim(),
          delivery_days: chosenDays,
        }),
      });
      const body = await response.json().catch(() => ({})) as Record<string, unknown>;
      if (response.ok) {
        setSubmitted(String(body.society_name ?? values.society_name));
        return;
      }
      if (response.status === 400) {
        setErrors(Object.fromEntries(Object.entries(body).map(([key, value]) => [key, Array.isArray(value) ? String(value[0]) : String(value)])));
        setFailure("Check the highlighted fields.");
      } else if (response.status === 429) {
        setFailure("Too many registrations from this connection. Try again in an hour.");
      } else {
        setFailure(typeof body.detail === "string" ? body.detail : "We could not submit your registration. Try again.");
      }
    } catch {
      setFailure("We could not reach Farm2Apartment. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    form.current?.reset();
    setChosenDays(["tue", "fri"]);
    setErrors({});
    setFailure("");
    setSubmitted(undefined);
    requestKey.current = undefined;
  }

  if (submitted !== undefined) {
    return (
      <div className="register-success" role="status">
        <span className="register-success-icon"><Icon name="checkCircle" size={32} /></span>
        <h2>Registration Received</h2>
        <p className="home-muted">
          Thank you for registering <strong>{submitted || "your apartment"}</strong>. Our community onboarding specialist
          will contact you within 24 hours.
        </p>
        <button type="button" className="register-outline" onClick={reset}>Register Another Apartment</button>
      </div>
    );
  }

  const fieldProps = (name: Field) => ({
    name, id: "register-" + name, "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? "register-" + name + "-error" : undefined,
    onChange: () => { requestKey.current = undefined; },
  });
  const error = (name: Field) => errors[name] && <span className="register-error" id={"register-" + name + "-error"}>{errors[name]}</span>;
  const label = (name: Field, text: string) => <label htmlFor={"register-" + name}>{text} <span className="register-required" aria-hidden="true">*</span></label>;

  return (
    <form ref={form} className="register-form" onSubmit={(event) => void submit(event)} noValidate>
      <fieldset disabled={busy}>
        <div className="register-field">
          {label("society_name", "Apartment / Society Name")}
          <input {...fieldProps("society_name")} required maxLength={160} placeholder="e.g., Prestige Lakeside Habitat" />
          {error("society_name")}
        </div>
        <div className="register-pair">
          <div className="register-field">
            {label("city", "City")}
            <select {...fieldProps("city")} required defaultValue="">
              <option value="" disabled>Select city</option>
              {cities.map((city) => <option key={city} value={city}>{city}</option>)}
            </select>
            {error("city")}
          </div>
          <div className="register-field">
            {label("pin_code", "PIN Code")}
            <input {...fieldProps("pin_code")} required inputMode="numeric" maxLength={6} autoComplete="postal-code" placeholder="e.g., 560066" />
            {error("pin_code")}
          </div>
        </div>
        <div className="register-pair">
          <div className="register-field">
            {label("total_flats", "Total Flats")}
            <input {...fieldProps("total_flats")} required type="number" min={10} max={100000} placeholder="e.g., 350" />
            {error("total_flats")}
          </div>
          <div className="register-field">
            {label("contact_name", "RWA Contact Name")}
            <input {...fieldProps("contact_name")} required maxLength={120} autoComplete="name" placeholder="e.g., Rajesh Kulkarni" />
            {error("contact_name")}
          </div>
        </div>
        <div className="register-pair">
          <div className="register-field">
            {label("mobile_number", "Indian Mobile Number")}
            <span className="register-phone">
              <span aria-hidden="true">+91</span>
              <input {...fieldProps("mobile_number")} required type="tel" inputMode="numeric" maxLength={11} autoComplete="tel-national" placeholder="98765 43210" />
            </span>
            {error("mobile_number")}
          </div>
          <div className="register-field">
            {label("email", "Email Address")}
            <input {...fieldProps("email")} required type="email" maxLength={254} autoComplete="email" placeholder="rwa@societyname.in" />
            {error("email")}
          </div>
        </div>
        <fieldset className="register-days" aria-describedby={errors.delivery_days ? "register-delivery_days-error" : "register-days-hint"}>
          <div className="register-days-head">
            <legend>Preferred Delivery Days <span className="register-required" aria-hidden="true">*</span></legend>
            <span className="home-muted" id="register-days-hint">Select 2 or more days</span>
          </div>
          <div className="register-day-list">
            {days.map((day) => (
              <label key={day.value} className="register-day">
                <input type="checkbox" checked={chosenDays.includes(day.value)} onChange={() => toggleDay(day.value)} />
                <span>{day.label}</span>
              </label>
            ))}
          </div>
          {error("delivery_days")}
        </fieldset>
        {failure && <p className="register-failure" role="alert">{failure}</p>}
        <button type="submit" className="register-submit">
          {busy ? "Submitting…" : "Submit Registration"} <Icon name="arrow" size={20} />
        </button>
      </fieldset>
    </form>
  );
}

export default function RegisterApartmentPage() {
  return (
    <div className="landing hiw home register">
      <a className="landing-skip" href="#register-content">Skip to content</a>
      <SiteHeader nav={nav} />
      <main id="register-content" tabIndex={-1} className="hiw-container register-main">
        <div className="register-intro">
          <p className="register-badge"><Icon name="apartment" size={18} />For RWAs &amp; Community Managers</p>
          <div className="register-heading">
            <h1>Bring Farm-Fresh Produce to Your Apartment Community</h1>
            <p className="hiw-lede">
              Partner with Farm2Apartment to give your residents direct access to traceable, harvest-fresh vegetables,
              fruits, and staples—delivered right to your society gate.
            </p>
          </div>
          <ul className="register-benefits">
            {benefits.map((benefit) => (
              <li className="hiw-panel" key={benefit.title}>
                <span className="register-benefit-icon"><Icon name={benefit.icon} size={22} /></span>
                <div>
                  <h2>{benefit.title}</h2>
                  <p className="home-muted">{benefit.text}</p>
                </div>
              </li>
            ))}
          </ul>
          <dl className="register-stats">
            {stats.map((stat) => <div key={stat.label}><dd>{stat.value}</dd><dt>{stat.label}</dt></div>)}
          </dl>
        </div>
        <section className="hiw-panel register-card" aria-labelledby="register-title">
          <div className="register-card-head">
            <h2 id="register-title">Register Your Apartment</h2>
            <p className="home-muted">
              Fill in your society details below. Our onboarding team will reach out within 24 hours to schedule a quick walkthrough.
            </p>
          </div>
          <RegistrationForm />
        </section>
      </main>
      <footer className="hiw-footer register-footer" id="contact">
        <div className="hiw-container">
          <div className="hiw-footer-grid register-footer-grid">
            <div>
              <a className="hiw-brand" href="/">
                <span className="home-brand-mark"><Icon name="leaf" size={16} /></span>
                Farm2Apartment
              </a>
              <p>Connecting urban apartment communities directly with verified Indian farms for fresh, traceable daily produce.</p>
            </div>
            <nav aria-label="Footer">
              {footerLinks.map(({ href, label, current }) => (
                <a key={label} href={href} aria-current={current ? "page" : undefined}>{label}</a>
              ))}
            </nav>
          </div>
          <p className="hiw-copyright">© 2025 Farm2Apartment. All rights reserved. | Support: +91 80 4568 9000 | support@farm2apartment.in</p>
        </div>
      </footer>
    </div>
  );
}
