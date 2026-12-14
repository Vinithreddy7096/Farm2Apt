import { useCallback, useEffect, useState } from "react";

import { intakeRequest } from "../api/intake";
import { DriverHandovers } from "../fulfillment/DriverPanels";
import HandoffWorkspace from "../fulfillment/HandoffWorkspace";
import { EmptyState, PageHead } from "../intake/presentation";
import { communityError, formatWindow, type AssignedCommunity } from "./community";
import "./communities.css";

export default function CoordinatorCommunities({ heading: Heading = "h1" }: { heading?: "h1" | "h2" }) {
  const [communities, setCommunities] = useState<AssignedCommunity[]>();
  const [error, setError] = useState("");
  const ApartmentHeading = Heading === "h1" ? "h2" : "h3";

  const load = useCallback(async () => {
    setError("");
    try {
      const result = await intakeRequest<{ communities: AssignedCommunity[] }>("coordinator/communities/");
      setCommunities(result.communities);
    } catch (cause) {
      setError(communityError(cause));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="intake" aria-label="Collection handoff">
      <PageHead heading={Heading} eyebrow="Apartment coordinator" title="Collection handoff">
        Delivery windows for the apartments you coordinate and the orders arriving at each one.
      </PageHead>
      {error && <div className="intake-error"><p role="alert">{error}</p>
        <button type="button" onClick={load}>Retry</button>
      </div>}
      {!communities && !error && <p role="status">Loading your apartment assignments…</p>}
      {communities?.length === 0 && (
        <EmptyState title="No approved apartments assigned.">
          An operations admin assigns coordinators once an apartment is approved.
        </EmptyState>
      )}
      {communities?.map((community) => (
        <section className="intake-card" key={community.id} aria-label={community.name}>
          <ApartmentHeading>{community.name}</ApartmentHeading>
          {community.windows.length ? (
            <ul className="community-records">
              {community.windows.map((window) => (
                <li className="community-record" key={window.id}>{formatWindow(window)}</li>
              ))}
            </ul>
          ) : <p className="intake-muted">No upcoming handoff windows.</p>}
        </section>
      ))}
      <DriverHandovers />
      <HandoffWorkspace heading="h2" coordinator />
    </section>
  );
}
