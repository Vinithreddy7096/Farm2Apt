import "./brand/tokens.css";
import { createRoot } from "react-dom/client";
import { Auth0Provider } from "@auth0/auth0-react";
import App from "./App";
import LandingPage, { signInRequested } from "./landing/LandingPage";
import { registerShell } from "./registerShell";
import { SignInFrame } from "./workspace/frames";
import { workspaceFromPath } from "./workspace/routes";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const { VITE_AUTH0_DOMAIN, VITE_AUTH0_CLIENT_ID, VITE_AUTH0_AUDIENCE } = import.meta.env;

if (document.documentElement.hasAttribute("data-offline-shell")) {
  root.render(<LandingPage />);
} else if (!VITE_AUTH0_DOMAIN || !VITE_AUTH0_CLIENT_ID || !VITE_AUTH0_AUDIENCE) {
  if (import.meta.env.DEV) {
    root.render(<App auth0Enabled={false} />);
  } else if (signInRequested || workspaceFromPath()) {
    root.render(<SignInFrame>
      <section className="card signin">
        <h1>Sign-in setup required</h1>
        <p>Set the Auth0 domain, client ID, and API audience to enable sign-in.</p>
      </section>
    </SignInFrame>);
  } else {
    root.render(<LandingPage />);
  }
} else {
  root.render(
    <Auth0Provider
      domain={VITE_AUTH0_DOMAIN}
      clientId={VITE_AUTH0_CLIENT_ID}
      authorizationParams={{
        redirect_uri: window.location.origin,
        audience: VITE_AUTH0_AUDIENCE,
      }}
    >
      <App />
    </Auth0Provider>,
  );
}

registerShell();
