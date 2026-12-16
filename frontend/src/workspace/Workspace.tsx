import { useEffect, useState, type ComponentType, type MouseEvent, type ReactNode } from "react";
import type { Identity } from "../api/session";
import ResidentShop from "../checkout/ResidentShop";
import CoordinatorCommunities from "../communities/CoordinatorCommunities";
import StaffCommunities from "../communities/StaffCommunities";
import DriverApp from "../driver/DriverApp";
import FarmerApp from "../farmer/FarmerApp";
import { PayoutAccountsReview, SupplierTickets } from "../intake/StaffFarmers";
import FinanceReconciliation from "../payments/FinanceReconciliation";
import NotificationCenter from "../notifications/NotificationCenter";
import ProcurementWorkspace from "../procurement/ProcurementWorkspace";
import WarehouseWorkspace from "../warehouse/WarehouseWorkspace";
import PilotDashboard from "../reporting/PilotDashboard";
import Settlements from "../settlements/Settlements";
import { Brand } from "./frames";
import { workspaceFromPath, workspacePath } from "./routes";
import "./phase5.css";

interface WorkspaceDefinition {
  label: string;
  Page: ComponentType<{ heading: "h1" | "h2" }>;
}

const pages: Record<string, WorkspaceDefinition> = {
  apartment_operator: { label: "Apartment operations", Page: StaffCommunities },
  coordinator: { label: "Collection handoff", Page: CoordinatorCommunities },
  farmer: { label: "Farmer partner", Page: FarmerApp },
  procurement: { label: "Procurement", Page: ProcurementWorkspace },
  warehouse: { label: "Warehouse receipts", Page: WarehouseWorkspace },
  resident: { label: "Resident workspace", Page: ResidentShop },
  driver: { label: "Driver", Page: DriverApp },
  finance: { label: "Finance and analytics", Page: FinanceReconciliation },
};

// Outline icons (24px grid) for the workspace navigation.
const icons: Record<string, string> = {
  apartment_operator: "M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 10h4a1 1 0 0 1 1 1v10M3 21h18M8 8h3M8 12h3M8 16h3",
  coordinator: "M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8Zm-1-4h18v4H3V4Zm7 8h4",
  farmer: "M12 21c0-6 3-10 8-11-1 6-4 10-8 11Zm0 0c0-5-2.5-8.5-7-9.5.5 5 3 8.5 7 9.5ZM12 21V9m0 0c0-3 1.5-5 4-6",
  procurement: "M9 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 8 2 2 4-4",
  warehouse: "M3 21V9l9-5 9 5v12M7 21v-8h10v8M7 17h10",
  resident: "M3 6h2l2.5 10h10L20 9H6.5M9 20h.01M17 20h.01",
  driver: "M3 7h11v9H3V7Zm11 3h4l3 3v3h-7v-6ZM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  finance: "M4 20V10m6 10V4m6 16v-7m4 7H2",
};

function NavIcon({ role }: { role: string }) {
  return (
    <svg className="workspace-nav-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d={icons[role]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

interface WorkspaceProps {
  identity: Identity;
  busy: boolean;
  onLogout: () => void;
  children: ReactNode;
}

export default function Workspace({ identity, busy, onLogout, children }: WorkspaceProps) {
  const roles = Object.keys(pages).filter((role) => identity.roles.includes(role));
  const [requested, setRequested] = useState(workspaceFromPath);
  const [visited, setVisited] = useState(() => new Set<string>());
  const current = requested === null ? roles[0] : roles.includes(requested) ? requested : undefined;
  const multiple = roles.length > 1;

  useEffect(() => {
    function restore() {
      setRequested(workspaceFromPath());
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);

  useEffect(() => {
    if (!current) return;
    if (requested === null) window.history.replaceState(window.history.state, "", workspacePath(current));
    setVisited((opened) => opened.has(current) ? opened : new Set([...opened, current]));
  }, [current, requested]);

  function open(role: string) {
    if (window.location.pathname !== workspacePath(role)) {
      window.history.pushState(null, "", workspacePath(role));
    }
    setRequested(role);
  }

  function follow(event: MouseEvent<HTMLAnchorElement>, role: string) {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    open(role);
  }

  return (
    <div className="workspace-shell">
      <a className="app-skip" href="#workspace-content">Skip to workspace</a>
      <header className="workspace-header">
        <div className="workspace-header-row">
          <div className="workspace-header-brand">
            <Brand />
            {current && <span className="workspace-header-label">{pages[current].label}</span>}
          </div>
          <div className="workspace-header-actions">
            {roles.length > 0 && <NotificationCenter identity={identity} onOpenWorkspace={open} />}
            <button className="workspace-signout" type="button" disabled={busy} onClick={onLogout}>Sign out</button>
          </div>
        </div>
      </header>
      <div className={multiple ? "workspace-layout workspace-layout--multiple" : "workspace-layout"}>
        {multiple && (
          <>
            <nav className="workspace-nav" aria-label="Workspaces">
              <p>Workspaces</p>
              {roles.map((role) => (
                <a key={role} href={workspacePath(role)} aria-current={current === role ? "page" : undefined} onClick={(event) => follow(event, role)}>
                  <NavIcon role={role} />{pages[role].label}
                </a>
              ))}
            </nav>
            <div className="workspace-picker">
              <label htmlFor="workspace-picker">Workspace</label>
              <select id="workspace-picker" value={current ?? ""} onChange={(event) => open(event.currentTarget.value)}>
                {!current && <option value="" disabled>Choose a workspace</option>}
                {roles.map((role) => <option key={role} value={role}>{pages[role].label}</option>)}
              </select>
            </div>
          </>
        )}
        <main id="workspace-content" className="workspace-content" tabIndex={-1}>
          {children}
          {roles.length === 0 && (
            <section className="card workspace-empty">
              <h1>No workspace assigned</h1>
              <p>Contact an administrator to get access to a workspace.</p>
            </section>
          )}
          {roles.length > 0 && !current && (
            <section className="card workspace-empty">
              <h1>Workspace unavailable</h1>
              <p>This account does not have access to that workspace.</p>
              <p><a href={workspacePath(roles[0])} onClick={(event) => follow(event, roles[0])}>Open {pages[roles[0]].label}</a></p>
            </section>
          )}
          {roles.filter((role) => role === current || visited.has(role)).map((role) => {
            const { Page } = pages[role];
            return (
              <div key={role} hidden={role !== current} className={"workspace-page workspace-page--" + role.replaceAll("_", "-")}>
                <Page heading="h1" />
                {role === "finance" && <><Settlements finance /><PayoutAccountsReview /><SupplierTickets /><PilotDashboard /></>}
              </div>
            );
          })}
        </main>
      </div>
    </div>
  );
}
