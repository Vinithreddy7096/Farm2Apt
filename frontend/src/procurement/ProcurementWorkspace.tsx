import { useState } from "react";
import StaffCampaigns from "../campaigns/StaffCampaigns";
import StaffCatalog from "../catalog/StaffCatalog";
import ProcurementPortal from "../intake/ProcurementPortal";
import { SupplierTickets } from "../intake/StaffFarmers";
import PurchaseOrders from "./PurchaseOrders";
import ResidentOrders from "./ResidentOrders";
import OperationsHealth from "./OperationsHealth";

const panels = {
  "Supplier intake": ProcurementPortal,
  "Purchase orders": PurchaseOrders,
  "Farmer support": SupplierTickets,
  "Catalog": StaffCatalog,
  "Resident orders": ResidentOrders,
  "Campaigns": StaffCampaigns,
  "Operations health": OperationsHealth,
};

export default function ProcurementWorkspace({ heading }: { heading: "h1" | "h2" }) {
  const [tab, setTab] = useState<keyof typeof panels>("Supplier intake");
  const Panel = panels[tab];

  return (
    <>
      <nav className="staff-navigation intake-actions" aria-label="Procurement workspace">
        {(Object.keys(panels) as Array<keyof typeof panels>).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            className={tab === name ? undefined : "staff-outline"}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      <Panel heading={heading} />
    </>
  );
}
