import { useEffect, useState, type ComponentType, type MouseEvent, type ReactNode } from "react";
import type { Identity } from "../api/session";
import ResidentShop from "../checkout/ResidentShop";
import CoordinatorCommunities from "../communities/CoordinatorCommunities";
import StaffCommunities from "../communities/StaffCommunities";
import FarmerPortal from "../intake/FarmerPortal";
import HandoffWorkspace from "../fulfillment/HandoffWorkspace";
import FinanceReconciliation from "../payments/FinanceReconciliation";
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
  farmer: { label: "Supplier workspace", Page: FarmerPortal },
  procurement: { label: "Procurement", Page: ProcurementWorkspace },
  warehouse: { label: "Warehouse receipts", Page: WarehouseWorkspace },
  resident: { label: "Resident workspace", Page: ResidentShop },
  driver: { label: "Delivery stops", Page: HandoffWorkspace },
  finance: { label: "Finance and analytics", Page: FinanceReconciliation },
};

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
          <Brand />
          <button className="workspace-signout" type="button" disabled={busy} onClick={onLogout}>Sign out</button>
        </div>
      </header>
      <div className={multiple ? "workspace-layout workspace-layout--multiple" : "workspace-layout"}>
        {multiple && (
          <>
            <nav className="workspace-nav" aria-label="Workspaces">
              <p>Workspaces</p>
              {roles.map((role) => (
                <a key={role} href={workspacePath(role)} aria-current={current === role ? "page" : undefined} onClick={(event) => follow(event, role)}>
                  {pages[role].label}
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
              <div key={role} hidden={role !== current}>
                <Page heading="h1" />
                {role === "finance" && <><Settlements finance /><PilotDashboard /></>}
                {role === "farmer" && <Settlements />}
              </div>
            );
          })}
        </main>
      </div>
    </div>
  );
}
