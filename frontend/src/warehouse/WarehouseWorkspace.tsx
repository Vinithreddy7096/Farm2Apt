import { useState } from "react";
import { DeliveryIncidents } from "../fulfillment/DriverPanels";
import WarehouseFulfillment from "../fulfillment/WarehouseFulfillment";
import WarehouseReceiving from "./WarehouseReceiving";

export default function WarehouseWorkspace({ heading }: { heading: "h1" | "h2" }) {
  const [view, setView] = useState<"receiving" | "fulfillment" | "incidents">("receiving");
  return (
    <>
      <nav className="staff-navigation intake-actions" aria-label="Warehouse workspace">
        <button type="button" aria-pressed={view === "receiving"} className={view === "receiving" ? undefined : "staff-outline"}
          onClick={() => setView("receiving")}>Receiving</button>
        <button type="button" aria-pressed={view === "fulfillment"} className={view === "fulfillment" ? undefined : "staff-outline"}
          onClick={() => setView("fulfillment")}>Fulfillment</button>
        <button type="button" aria-pressed={view === "incidents"} className={view === "incidents" ? undefined : "staff-outline"}
          onClick={() => setView("incidents")}>Driver incidents</button>
      </nav>
      {view === "receiving" ? <WarehouseReceiving heading={heading} />
        : view === "fulfillment" ? <WarehouseFulfillment heading={heading} /> : <DeliveryIncidents />}
    </>
  );
}
