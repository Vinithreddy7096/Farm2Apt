import { useAuth0 } from "@auth0/auth0-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getIdentity, signIn, signInWithAuth0, signOut, type Identity } from "./api/session";
import ResidentShop from "./checkout/ResidentShop";
import useOnline from "./checkout/useOnline";
import CoordinatorCommunities from "./communities/CoordinatorCommunities";
import StaffCommunities from "./communities/StaffCommunities";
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

function AppShell({ identity, error, busy, authLoading, signInPanel, onRetry, onLogout }: ShellProps) {
  const online = useOnline();
  const visibleRoles = identity?.roles.filter((role) => role in views) ?? [];
  return (
    <>
      <header>
        <strong>Farm to Apartment</strong>
        {identity && <button className="secondary" disabled={busy} onClick={onLogout}>Sign out</button>}
      </header>
      <main className={visibleRoles.some((role) => ["resident", "procurement", "warehouse", "apartment_operator"].includes(role)) ? "workspace-wide" : undefined}>
        {!online && <p className="connection-notice" role="status">You’re offline. Connect to sign in or submit an order.</p>}
        {!identity && <p className="signin-back"><a href="/">Back to home</a></p>}
        {error && <p role="alert" className="error">{error}</p>}
        {(authLoading || identity === undefined) && (error
          ? <button onClick={onRetry}>Retry</button>
          : <p role="status">Checking your session…</p>)}
        {identity === null && signInPanel}
        {identity && visibleRoles.length === 0 && (
          <section className="card">
            <h1>No workspace assigned</h1>
            <p>Your account is signed in, but it does not yet have a workspace. Contact an administrator for access.</p>
          </section>
        )}
        {identity && visibleRoles.map((role, index) => {
          const heading = index === 0 ? "h1" : "h2";
          const Heading = heading;
          if (role === "resident") return <ResidentShop key={identity.id} heading={heading} />;
          if (role === "coordinator") return <CoordinatorCommunities key={"coordinator-" + identity.id} heading={heading} />;
          if (role === "apartment_operator") return <StaffCommunities key={"apartment_operator-" + identity.id} heading={heading} />;
          if (role === "farmer") return <FarmerPortal key={`${role}-${identity.id}`} heading={heading} />;
          if (role === "procurement") return <ProcurementWorkspace key={`${role}-${identity.id}`} heading={heading} />;
          if (role === "warehouse") return <WarehouseReceiving key={`${role}-${identity.id}`} heading={heading} />;
          const { title, description } = views[role];
          return <section className="card" key={role}><Heading>{title}</Heading><p>{description}</p></section>;
        })}
      </main>
    </>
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
          <p>Sign in or create an account securely with Auth0.</p>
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
