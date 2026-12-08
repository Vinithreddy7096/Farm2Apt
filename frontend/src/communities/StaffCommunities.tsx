import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import { intakeRequest } from "../api/intake";
import {
  communityError, type Enrollment, type Mutation, type StaffCommunity, type StaffCommunityDetails,
  staffCommunities, type StaffWindow,
} from "./community";
import EnrollmentPanel from "./EnrollmentPanel";
import HubDetailsPanel from "./HubDetailsPanel";
import InvitePanel from "./InvitePanel";
import JoinRequestsPanel from "./JoinRequestsPanel";
import RegistrationRequests from "./RegistrationRequests";
import WindowsPanel from "./WindowsPanel";
import "./communities.css";

function ApprovalStatus({ approved }: { approved: boolean }) {
  return <span className={`intake-status intake-status--${approved ? "approved" : "pending"}`}>
    {approved ? "Approved" : "Pending approval"}
  </span>;
}

export default function StaffCommunities({ heading: Heading = "h1" }: { heading?: "h1" | "h2" }) {
  const [search, setSearch] = useState("");
  const [communities, setCommunities] = useState<StaffCommunity[]>();
  const [selected, setSelected] = useState<StaffCommunityDetails>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const communityName = useRef<HTMLInputElement>(null);
  const DetailHeading = Heading === "h1" ? "h2" : "h3";

  const refresh = useCallback(async () => {
    setError("");
    try {
      const result = await intakeRequest<{ communities: StaffCommunity[] }>(staffCommunities);
      setCommunities(result.communities);
      setSelected((current) => {
        if (!current) return current;
        const summary = result.communities.find(({ id }) => id === current.id);
        return summary ? { ...current, ...summary } : current;
      });
    } catch (cause) {
      setError(communityError(cause));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function select(id: number) {
    const apartment = await intakeRequest<StaffCommunityDetails>(`${staffCommunities}${id}/`);
    setSelected(apartment);
  }

  const mutate: Mutation = async (work, success) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setNotice(success);
      return true;
    } catch (cause) {
      setError(communityError(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  async function addApartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = communityName.current?.value.trim();
    if (!name) return;
    const saved = await mutate(async () => {
      const item = await intakeRequest<StaffCommunity>(staffCommunities, { method: "POST", body: { name } });
      setCommunities((current) => [...(current ?? []), item].sort((a, b) => a.name.localeCompare(b.name)));
      setSelected({ ...item, memberships: [], coordinators: [], windows: [], launch_waitlist: [] });
    }, "Apartment added.");
    if (saved && communityName.current) communityName.current.value = "";
  }

  function setApproval(apartment: StaffCommunityDetails) {
    const approved = !apartment.pilot_approved;
    return mutate(async () => {
      const updated = await intakeRequest<StaffCommunity>(`${staffCommunities}${apartment.id}/`, {
        method: "PATCH", body: { pilot_approved: approved },
      });
      setSelected((current) => current && { ...current, ...updated });
      setCommunities((items) => items?.map((item) => item.id === updated.id ? updated : item));
    }, approved ? "Apartment approved for the pilot." : "Pilot access paused.");
  }

  function newJoinCode(apartmentId: number) {
    return mutate(async () => {
      const { join_code } = await intakeRequest<{ join_code: string }>(`${staffCommunities}${apartmentId}/join-code/`, { method: "POST", body: {} });
      setSelected((current) => current && current.id === apartmentId ? { ...current, join_code } : current);
    }, "New invitation code issued. Reprint the lobby poster.");
  }

  function saveHubDetails(apartmentId: number, body: object) {
    return mutate(async () => {
      const updated = await intakeRequest<StaffCommunity>(`${staffCommunities}${apartmentId}/`, { method: "PATCH", body });
      setSelected((current) => current && { ...current, ...updated });
      setCommunities((items) => items?.map((item) => item.id === updated.id ? updated : item));
    }, "Hub details saved.");
  }

  function updateEnrollment(id: number, key: "coordinators" | "memberships", username: string, active: boolean) {
    return mutate(async () => {
      const updated = await intakeRequest<Enrollment>(`${staffCommunities}${id}/${key}/`, {
        method: "POST", body: { username, active },
      });
      setSelected((current) => current && {
        ...current,
        [key]: [...current[key].filter((item) => item.username !== updated.username), updated]
          .sort((a, b) => a.username.localeCompare(b.username)),
      });
    }, active ? "Account enrolled." : "Account removed from the active roster.");
  }

  function updateWindow(apartmentId: number, windowId: number | undefined, body: object) {
    return mutate(async () => {
      const path = `${staffCommunities}${apartmentId}/delivery-windows/`;
      const window = await intakeRequest<StaffWindow>(windowId ? `${path}${windowId}/` : path, {
        method: windowId ? "PATCH" : "POST", body,
      });
      setSelected((current) => current && {
        ...current,
        windows: [...current.windows.filter((item) => item.id !== window.id), window]
          .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id - b.id),
      });
    }, windowId ? "Delivery window updated." : "Delivery window added.");
  }

  const searchTerm = search.trim().toLocaleLowerCase();
  const directory = communities?.filter(({ name }) => name.toLocaleLowerCase().includes(searchTerm));

  return (
    <section className="intake community-workspace" aria-label="Apartment operations">
      <div className="intake-heading">
        <Heading>Apartment operations</Heading>
        <p className="intake-muted">All delivery windows use India time.</p>
      </div>
      {error && <div className="intake-error"><p role="alert">{error}</p>
        {!communities && <button type="button" onClick={refresh}>Retry</button>}
      </div>}
      {notice && <p role="status" className="intake-success">{notice}</p>}
      <div className="intake-columns">
        <div className="intake-card intake-group community-directory">
          <DetailHeading>Communities</DetailHeading>
          <form onSubmit={addApartment}>
            <label>Apartment name<input ref={communityName} name="name" required maxLength={160} disabled={busy} /></label>
            <button type="submit" disabled={busy}>Add apartment</button>
          </form>
          {!communities && !error && <p role="status">Loading apartments…</p>}
          {communities?.length === 0 && <p className="intake-muted">No apartments registered.</p>}
          {!!communities?.length && (
            <label className="community-search">Find an apartment
              <input type="search" placeholder="Search by name" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
            </label>
          )}
          {!!communities?.length && directory?.length === 0 && <p role="status">No apartments match your search.</p>}
          <ul className="community-records">
            {directory?.map((item) => (
              <li key={item.id}>
                <button type="button" className="intake-outline community-select" disabled={busy}
                  aria-pressed={selected?.id === item.id} onClick={() => void mutate(() => select(item.id), "")}>
                  <strong>{item.name}</strong><ApprovalStatus approved={item.pilot_approved} />
                </button>
              </li>
            ))}
          </ul>
        </div>
        {selected ? (
          <section key={selected.id} className="intake-card intake-group community-details" aria-label={selected.name}>
            <DetailHeading>{selected.name}</DetailHeading>
            <section className="intake-card community-section">
              <div className="intake-heading"><h3>Pilot approval</h3>
                <ApprovalStatus approved={selected.pilot_approved} />
              </div>
              <p>{selected.pilot_approved
                ? "Active members can see bookable delivery windows."
                : "Residents can book windows once the apartment is approved."}</p>
              <button type="button" className={selected.pilot_approved ? "intake-outline" : undefined} disabled={busy}
                onClick={() => void setApproval(selected)}>
                {selected.pilot_approved ? "Pause pilot access" : "Approve for pilot"}
              </button>
            </section>
            <HubDetailsPanel apartment={selected} busy={busy} onSave={(body) => saveHubDetails(selected.id, body)} />
            {selected.pilot_approved && <InvitePanel apartment={selected} busy={busy} onNewCode={() => newJoinCode(selected.id)} />}
            <EnrollmentPanel coordinator records={selected.coordinators} busy={busy}
              onSave={(username, active) => updateEnrollment(selected.id, "coordinators", username, active)} />
            <EnrollmentPanel records={selected.memberships} busy={busy}
              onSave={(username, active) => updateEnrollment(selected.id, "memberships", username, active)} />
            <WindowsPanel windows={selected.windows} busy={busy}
              onSave={(windowId, body) => updateWindow(selected.id, windowId, body)} />
          </section>
        ) : <p className="intake-muted">Select an apartment to manage approval, accounts and delivery windows.</p>}
      </div>
      <JoinRequestsPanel heading={DetailHeading} onDecided={(apartmentId) => {
        if (selected?.id === apartmentId) void select(apartmentId);
      }} />
      <RegistrationRequests heading={DetailHeading} onApproved={refresh} />
    </section>
  );
}
