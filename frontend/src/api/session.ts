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

export async function csrfToken() {
  const csrf = await fetch(api + "auth/csrf/", { cache: "no-store" });
  const token = document.cookie.split("; ").find((cookie) => cookie.startsWith("csrftoken="));
  if (!csrf.ok || !token) throw new Error("Could not start a secure session.");
  return decodeURIComponent(token.slice("csrftoken=".length));
}

async function changeSession(action: "login" | "logout", body?: object) {
  const response = await fetch(api + "auth/" + action + "/", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-CSRFToken": await csrfToken(),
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

export async function signInWithAuth0(accessToken: string) {
  const response = await fetch(api + "auth/auth0/", {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "X-CSRFToken": await csrfToken(),
    },
  });
  if (!response.ok) {
    throw new Error(response.status === 503
      ? "Auth0 sign-in is not configured on the server."
      : "Could not sign in with Auth0. Try again.");
  }
}

export function signOut() {
  return changeSession("logout");
}
