export function workspaceFromPath() {
  const match = /^\/workspaces\/([a-z]+(?:-[a-z]+)*)\/?$/.exec(window.location.pathname);
  return match ? match[1].replaceAll("-", "_") : null;
}

export function workspacePath(role: string) {
  return "/workspaces/" + role.replaceAll("_", "-");
}
const portalNames: Record<string, string> = {
  apartment_operator: "Apartment Operations",
  coordinator: "Collection Handoff",
  farmer: "Supplier Workspace",
  procurement: "Procurement",
  warehouse: "Warehouse Receipts",
  resident: "Resident Workspace",
  driver: "Delivery Stops",
  finance: "Finance and Analytics",
};


export function workspaceSignInTitle(role: string | null) {
  return role && Object.hasOwn(portalNames, role) ? "Sign in to " + portalNames[role] : "Sign in";
}
