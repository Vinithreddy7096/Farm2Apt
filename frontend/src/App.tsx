import { useAuth0 } from "@auth0/auth0-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getIdentity, signIn, signInWithAuth0, signOut, type Identity } from "./api/session";
import FarmerPortal from "./intake/FarmerPortal";
import LandingPage, { signInRequested } from "./landing/LandingPage";
import ProcurementWorkspace from "./procurement/ProcurementWorkspace";
import WarehouseReceiving from "./warehouse/WarehouseReceiving";

const query = new URLSearchParams(window.location.search);
const auth0Callback = query.has("state") && (query.has("code") || query.has("error"));

const views: Record<string, { title: string; description: string }> = {
  resident: { title: "Resident workspace", description: "Browse packs and check your apartment’s collection window." },
  farmer: { title: "Supplier workspace", description: "Review your supplier profile and prepare pack availability." },
  procurement: { title: "Supplier approvals", description: "Review suppliers and availability submissions." },
  coordinator: { title: "Collection handoff", description: "Review handoffs for your assigned apartments." },
  apartment_operator: { title: "Apartment operations", description: "Review participating apartments and coordinator assignments." },
  warehouse: { title: "Warehouse receipts", description: "Review expected stock and record receiving discrepancies." },
  driver: { title: "Delivery stops", description: "Review delivery windows and stop handoffs." },
  finance: { title: "Finance and analytics", description: "Review payment, refund and settlement records." },
};

interface ShellProps {
  identity: Identity | null | undefined;
  error: string;
  busy: boolean;
  authLoading?: boolean;
  signInPanel: ReactNode;
  onRetry: () => void;
  onLogout: () => void;
}

export function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M20 4c-8.5 0-14 4.6-14 11 0 1.5.4 2.8 1 3.9L4.3 21.6l1.4 1.4 2.7-2.7c1.1.6 2.4 1 3.9 1C18.6 21.3 20 12 20 4Zm-7.7 15.3c-.9 0-1.8-.2-2.5-.6 2-2.4 4.4-5.1 7.7-8.1-3.6 2.2-6.4 4.6-8.9 6.7-.4-.7-.6-1.5-.6-2.3 0-4.8 4-8.5 10-8.9-.5 6.4-1.8 13.2-5.7 13.2Z" /></svg>
      </span>
      <span className="brand-text">
        <span className="brand-name">Farm to Apartment</span>
        {subtitle && <span className="brand-sub">{subtitle}</span>}
      </span>
    </span>
  );
}

function AppShell({ identity, error, busy, authLoading, signInPanel, onRetry, onLogout }: ShellProps) {
  const visibleRoles = identity?.roles.filter((role) => role in views) ?? [];
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const requested = hash.replace(/^#workspace-/, "");
  const activeRole = visibleRoles.includes(requested) ? requested : visibleRoles[0];
  const status = (authLoading || identity === undefined) && (error
    ? <button onClick={onRetry}>Retry</button>
    : <p role="status" className="shell-loading">Checking your session…</p>);

  if (!identity) {
    return (
      <div className="auth">
        <div className="auth-visual" aria-hidden="true">
          <div className="auth-visual-copy">
            <p className="auth-quote">Fresh from farms within 50&nbsp;km, shared by your apartment community.</p>
            <p className="auth-quote-sub">Suppliers, procurement and hub teams work from one place.</p>
          </div>
        </div>
        <main className="auth-main">
          <div className="auth-panel">
            <a href="/" className="auth-brand-link"><Brand /></a>
            <p className="signin-back"><a href="/">Back to home</a></p>
            {error && <p role="alert" className="error">{error}</p>}
            {status}
            {identity === null && signInPanel}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="shell">
      <header className="shell-bar">
        <Brand subtitle="Operations" />
        {visibleRoles.length > 0 && (
          <nav className="shell-nav" aria-label="Workspaces">
            <p className="shell-nav-label">Workspaces</p>
            <ul>
              {visibleRoles.map((role) => (
                <li key={role}>
                  <a href={`#workspace-${role}`} aria-current={role === activeRole ? "page" : undefined}>
                    <span className="shell-nav-dot" aria-hidden="true" />{views[role].title}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <div className="shell-account">
          <span className="shell-session"><span className="shell-live" aria-hidden="true" />Signed in</span>
          <button className="secondary" disabled={busy} onClick={onLogout}>Sign out</button>
        </div>
      </header>
      <main className="shell-main">
        {error && <p role="alert" className="error">{error}</p>}
        {status}
        {visibleRoles.length === 0 && (
          <section className="card empty-card">
            <h1>No workspace assigned</h1>
            <p>Your account is signed in, but it does not yet have a workspace. Contact an administrator for access.</p>
          </section>
        )}
        {visibleRoles.filter((role) => role === activeRole).map((role) => {
          const heading = "h1";
          const Heading = heading;
          let content: ReactNode;
          if (role === "farmer") content = <FarmerPortal heading={heading} />;
          else if (role === "procurement") content = <ProcurementWorkspace heading={heading} />;
          else if (role === "warehouse") content = <WarehouseReceiving heading={heading} />;
          else {
            const { title, description } = views[role];
            content = (
              <section className="intake">
                <header className="page-head"><Heading>{title}</Heading><p className="page-sub">{description}</p></header>
                <div className="intake-card empty-card"><p className="intake-muted">This workspace opens in a later phase.</p></div>
              </section>
            );
          }
          return <div className="workspace" key={`${role}-${identity.id}`}>{content}</div>;
        })}
      </main>
    </div>
  );
}

function Auth0App() {
  const {
    error: auth0Error,
    getAccessTokenSilently,
    isAuthenticated,
    isLoading: auth0Loading,
    loginWithRedirect,
    logout,
  } = useAuth0();
  const [identity, setIdentity] = useState<Identity | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      let user = await getIdentity();
      if (!user && isAuthenticated) {
        await signInWithAuth0(await getAccessTokenSilently());
        user = await getIdentity();
        if (!user) throw new Error("Your session could not be opened.");
      }
      setIdentity(user);
    } catch {
      setError("Could not check your session. Try again.");
    }
  }, [getAccessTokenSilently, isAuthenticated]);

  useEffect(() => {
    if (!auth0Loading) void refresh();
  }, [auth0Loading, refresh]);

  async function handleAuth0SignIn(screenHint: "login" | "signup") {
    setBusy(true);
    setError("");
    try {
      await loginWithRedirect({ authorizationParams: { screen_hint: screenHint } });
    } catch (cause) {
      setBusy(false);
      setError(cause instanceof Error ? cause.message : "Could not start Auth0 sign-in.");
    }
  }

  async function handleLogout() {
    setBusy(true);
    setError("");
    try {
      await signOut();
      setIdentity(null);
      await logout({ logoutParams: { returnTo: window.location.origin } });
    } catch {
      setBusy(false);
      setError("Could not sign out. Try again.");
    }
  }

  if (!signInRequested && !auth0Callback && !isAuthenticated && !identity) return <LandingPage />;

  return (
    <AppShell
      identity={identity}
      error={error || (auth0Error && !identity ? "Could not complete Auth0 sign-in. Try again." : "")}
      busy={busy}
      authLoading={auth0Loading}
      onRetry={() => void refresh()}
      onLogout={() => void handleLogout()}
      signInPanel={
        <section className="card signin">
          <h1>Sign in</h1>
          <p className="signin-lede">Sign in or create an account securely with Auth0.</p>
          <div className="auth-actions">
            <button disabled={busy} onClick={() => void handleAuth0SignIn("login")}>
              {busy ? "Opening Auth0…" : "Sign in"}
            </button>
            <button className="secondary auth-secondary" disabled={busy} onClick={() => void handleAuth0SignIn("signup")}>
              Create account
            </button>
          </div>
        </section>
      }
    />
  );
}

function LocalApp() {
  const [identity, setIdentity] = useState<Identity | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      setIdentity(await getIdentity());
    } catch {
      setError("Could not check your session. Try again.");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await signIn(String(fields.get("username")), String(fields.get("password")));
      const user = await getIdentity();
      if (!user) throw new Error("Your session could not be opened.");
      setIdentity(user);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    setError("");
    try {
      await signOut();
      setIdentity(null);
    } catch {
      setError("Could not sign out. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!signInRequested && !identity) return <LandingPage />;

  return (
    <AppShell
      identity={identity}
      error={error}
      busy={busy}
      onRetry={() => void refresh()}
      onLogout={() => void handleLogout()}
      signInPanel={
        <section className="card signin">
          <h1>Sign in</h1>
          <p className="signin-lede">Use your supplier, procurement, warehouse or resident account.</p>
          <form onSubmit={handleSubmit}>
            <label>Username<input name="username" autoComplete="username" required maxLength={150} /></label>
            <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
            <button disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
          </form>
        </section>
      }
    />
  );
}

export default function App({ auth0Enabled = true }: { auth0Enabled?: boolean }) {
  return auth0Enabled ? <Auth0App /> : <LocalApp />;
}
