import { useState } from "react";
import ProcurementPortal from "../intake/ProcurementPortal";
import PurchaseOrders from "./PurchaseOrders";

export default function ProcurementWorkspace({ heading }: { heading: "h1" | "h2" }) {
  const [orders, showOrders] = useState(false);
  return (
    <>
      <nav className="staff-navigation intake-actions" aria-label="Procurement workspace">
        <button type="button" aria-pressed={!orders} className={!orders ? undefined : "staff-outline"} onClick={() => showOrders(false)}>Supplier intake</button>
        <button type="button" aria-pressed={orders} className={orders ? undefined : "staff-outline"} onClick={() => showOrders(true)}>Purchase orders</button>
      </nav>
      {orders ? <PurchaseOrders heading={heading} /> : <ProcurementPortal heading={heading} />}
    </>
  );
}
