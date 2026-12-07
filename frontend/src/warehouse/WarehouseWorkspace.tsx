import { useState } from "react";
import WarehouseFulfillment from "../fulfillment/WarehouseFulfillment";
import WarehouseReceiving from "./WarehouseReceiving";

export default function WarehouseWorkspace({ heading }: { heading: "h1" | "h2" }) {
  const [view, setView] = useState<"receiving" | "fulfillment">("receiving");
  return (
    <>
      <nav className="staff-navigation intake-actions" aria-label="Warehouse workspace">
        <button type="button" aria-pressed={view === "receiving"} className={view === "receiving" ? undefined : "staff-outline"}
          onClick={() => setView("receiving")}>Receiving</button>
        <button type="button" aria-pressed={view === "fulfillment"} className={view === "fulfillment" ? undefined : "staff-outline"}
          onClick={() => setView("fulfillment")}>Fulfillment</button>
      </nav>
      {view === "receiving" ? <WarehouseReceiving heading={heading} /> : <WarehouseFulfillment heading={heading} />}
    </>
  );
}
