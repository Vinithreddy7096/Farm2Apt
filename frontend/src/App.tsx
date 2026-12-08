import { useAuth0 } from "@auth0/auth0-react";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getIdentity, signIn, signInWithAuth0, signOut, WorkspaceAccessError, type Identity } from "./api/session";
import useOnline from "./checkout/useOnline";
import LandingPage, { isPublicPath, signInRequested } from "./landing/LandingPage";
import { SignInFrame } from "./workspace/frames";
import { workspaceFromPath, workspacePath, workspaceSignInTitle } from "./workspace/routes";
import Workspace from "./workspace/Workspace";

const query = new URLSearchParams(window.location.search);
const auth0Callback = query.has("state") && (query.has("code") || query.has("error"));
const homeRequested = isPublicPath(window.location.pathname) && !signInRequested && !auth0Callback;

/** A public page that asked for sign-in, such as Join Your Community, to return to afterwards. */
function publicReturnPath() {
  const path = window.location.pathname;
  return path !== "/" && isPublicPath(path) ? path : null;
}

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
  const feedback = (
    <>
      {!online && <p className="connection-notice" role="status">You’re offline. Connect to sign in or submit an order.</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </>
  );
  if (identity) return <Workspace key={identity.id} identity={identity} busy={busy} onLogout={onLogout}>{feedback}</Workspace>;

  return (
    <SignInFrame>
      {feedback}
      {(authLoading || identity === undefined) && (error
        ? <button type="button" onClick={onRetry}>Retry</button>
        : <p role="status">Checking your session…</p>)}
      {identity === null && signInPanel}
    </SignInFrame>
  );
}

type AuthMethod = "google" | "login" | "signup";

function authEntryOrigin() {
  const configured = import.meta.env.DEV && import.meta.env.VITE_AUTH0_LOCAL_ORIGIN;
  if (configured && URL.canParse(configured)) {
    const origin = new URL(configured);
    if (["http:", "https:"].includes(origin.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
      return origin.origin;
    }
  }
  return window.location.origin;
}

export default function App({ auth0Enabled = true }: { auth0Enabled?: boolean }) {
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
  const authLoading = auth0Enabled && auth0Loading;
  const usingAuth0 = auth0Enabled && isAuthenticated;
  const entryOrigin = authEntryOrigin();

  const refresh = useCallback(async () => {
    setError("");
    try {
      let user = await getIdentity();
      if (!user && usingAuth0) {
        await signInWithAuth0(await getAccessTokenSilently(), workspaceFromPath());
        user = await getIdentity();
        if (!user) throw new Error("Your session could not be opened.");
      }
      setIdentity(user);
    } catch (cause) {
      if (cause instanceof WorkspaceAccessError) {
        setIdentity(null);
        setError(cause.message);
      } else {
        setError("Could not check your session. Try again.");
      }
    }
  }, [getAccessTokenSilently, usingAuth0]);

  const startSignIn = useCallback(async (method: AuthMethod) => {
    setBusy(true);
    setError("");
    const workspace = workspaceFromPath();
    const returnTo = workspace ? workspacePath(workspace) : publicReturnPath() ?? "/";
    try {
      if (entryOrigin !== window.location.origin) {
        const destination = new URL(returnTo, entryOrigin);
        destination.searchParams.set("sign-in", method);
        window.location.assign(destination);
        return;
      }
      await loginWithRedirect({
        authorizationParams: {
          screen_hint: method === "signup" ? "signup" : "login",
          ...(method === "google" && { connection: "google-oauth2" }),
          ...(usingAuth0 && { prompt: "login" }),
        },
        appState: { returnTo },
      });
    } catch (cause) {
      setBusy(false);
      setIdentity(null);
      setError(cause instanceof Error ? cause.message : "Could not start sign-in. Try again.");
    }
  }, [entryOrigin, loginWithRedirect, usingAuth0]);

  useEffect(() => {
    if (authLoading || homeRequested) return;
    const url = new URL(window.location.href);
    const method = url.searchParams.get("sign-in");
    if (auth0Enabled && (method === "google" || method === "login" || method === "signup")) {
      url.searchParams.delete("sign-in");
      window.history.replaceState(window.history.state, "", url);
      void startSignIn(method);
    } else {
      void refresh();
    }
  }, [authLoading, auth0Enabled, refresh, startSignIn]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await signIn(String(fields.get("username")), String(fields.get("password")), workspaceFromPath());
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
      if (usingAuth0) await logout({ logoutParams: { returnTo: window.location.origin } });
    } catch {
      setError("Could not sign out. Try again.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const back = publicReturnPath();
    if (identity && back && !homeRequested) window.location.replace(back);
  }, [identity]);

  const workspace = workspaceFromPath();
  if (homeRequested) return <LandingPage />;
  // Don't mount a workspace (which rewrites the URL) while returning to the public page that asked for sign-in.
  if (identity && !homeRequested && publicReturnPath()) return <p role="status" className="shell-loading">Returning…</p>;
  const allowSignup = !workspace || workspace === "resident" || workspace === "farmer";

  return (
    <AppShell
      identity={identity}
      error={error || (auth0Enabled && auth0Error && !identity ? "Could not complete Auth0 sign-in. Try again." : "")}
      busy={busy}
      authLoading={authLoading}
      onRetry={() => void refresh()}
      onLogout={() => void handleLogout()}
      signInPanel={
        <section className="card signin">
          <h1>{workspaceSignInTitle(workspace)}</h1>
          {!allowSignup && <p>Use the account assigned to this workspace.</p>}
          <div className="auth-actions">
            <button className="auth-google" type="button" disabled={!auth0Enabled || busy} onClick={() => void startSignIn("google")}>
              <img src="/branding/google-g.png" alt="" width="18" height="18" />
              Continue with Google
            </button>
            {!auth0Enabled && <p className="auth-note">Google sign-in is unavailable in this preview.</p>}
          </div>
          {import.meta.env.DEV ? (
            <>
              <p className="auth-divider">or use a local account</p>
              <form className="auth-password" onSubmit={handleSubmit}>
                <label>Username<input name="username" autoComplete="username" required maxLength={150} /></label>
                <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
                <button disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
              </form>
            </>
          ) : (
            <div className="auth-actions">
              <button className="secondary auth-secondary" type="button" disabled={busy} onClick={() => void startSignIn("login")}>
                Other sign-in options
              </button>
              {allowSignup && (
                <button className="secondary auth-secondary" type="button" disabled={busy} onClick={() => void startSignIn("signup")}>
                  Create account
                </button>
              )}
            </div>
          )}
        </section>
      }
    />
  );
}
