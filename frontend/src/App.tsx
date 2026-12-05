import { useEffect, useState, type FormEvent } from "react";
import { getIdentity, signIn, signOut, type Identity } from "./api/session";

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

export default function App() {
  const [identity, setIdentity] = useState<Identity | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setError("");
    try {
      setIdentity(await getIdentity());
    } catch {
      setError("Could not check your session. Try again.");
    }
  }

  useEffect(() => { void refresh(); }, []);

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

  const visibleViews = identity?.roles.flatMap((role) => views[role] ? [views[role]] : []) ?? [];
  return (
    <>
      <header>
        <strong>Farm to Apartment</strong>
        {identity && <button className="secondary" disabled={busy} onClick={handleLogout}>Sign out</button>}
      </header>
      <main>
        {error && <p role="alert" className="error">{error}</p>}
        {identity === undefined && (error
          ? <button onClick={refresh}>Retry</button>
          : <p role="status">Checking your session…</p>)}
        {identity === null && (
          <section className="card signin">
            <h1>Sign in</h1>
            <form onSubmit={handleSubmit}>
              <label>Username<input name="username" autoComplete="username" required maxLength={150} /></label>
              <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
              <button disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
            </form>
          </section>
        )}
        {identity && visibleViews.length === 0 && <h1>No workspace assigned</h1>}
        {identity && visibleViews.map(({ title, description }, index) => (
          <section className="card" key={title}>
            {index === 0 ? <h1>{title}</h1> : <h2>{title}</h2>}
            <p>{description}</p>
          </section>
        ))}
      </main>
    </>
  );
}
