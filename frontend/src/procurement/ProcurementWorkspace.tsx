import { useState } from "react";
import ProcurementPortal from "../intake/ProcurementPortal";
import PurchaseOrders from "./PurchaseOrders";

export default function ProcurementWorkspace({ heading }: { heading: "h1" | "h2" }) {
  const [orders, showOrders] = useState(false);
  return (
    <>
      <nav className="staff-navigation tabs" aria-label="Procurement workspace">
        <button type="button" aria-pressed={!orders} className="tab" onClick={() => showOrders(false)}>Supplier intake</button>
        <button type="button" aria-pressed={orders} className="tab" onClick={() => showOrders(true)}>Purchase orders</button>
      </nav>
      {orders ? <PurchaseOrders heading={heading} /> : <ProcurementPortal heading={heading} />}
    </>
  );
}
