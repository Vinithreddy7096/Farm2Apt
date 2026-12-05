export interface Identity {
  id: number;
  roles: string[];
  scopes: { apartment_ids: number[]; supplier_ids: number[] };
}

const api = "/api/v1/";

export async function getIdentity(): Promise<Identity | null> {
  const response = await fetch(api + "me/", { cache: "no-store" });
  if (response.status === 403) return null;
  if (!response.ok) throw new Error("Could not check your session.");
  return response.json();
}

async function changeSession(action: "login" | "logout", body?: object) {
  const csrf = await fetch(api + "auth/csrf/", { cache: "no-store" });
  const token = document.cookie.split("; ").find((cookie) => cookie.startsWith("csrftoken="));
  if (!csrf.ok || !token) throw new Error("Could not start a secure session.");

  const response = await fetch(api + "auth/" + action + "/", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-CSRFToken": decodeURIComponent(token.slice("csrftoken=".length)),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (action === "login" && response.status === 400) {
    throw new Error("Invalid username or password.");
  }
  if (!response.ok) {
    throw new Error(action === "login" ? "Could not sign in. Try again." : "Could not sign out. Try again.");
  }
}

export function signIn(username: string, password: string) {
  return changeSession("login", { username, password });
}

export function signOut() {
  return changeSession("logout");
}
