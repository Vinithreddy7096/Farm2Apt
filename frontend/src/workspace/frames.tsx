import type { ReactNode } from "react";
import Logo from "../brand/Logo";
import "./workspace.css";

export function Brand() {
  return <Logo className="workspace-brand" />;
}

export function SignInFrame({ children }: { children: ReactNode }) {
  return (
    <div className="auth-shell">
      <main className="auth-layout">
        <div className="auth-content">
          <Brand />
          <a className="auth-back" href="/">← <span>Back to home</span></a>
          <div className="auth-body">{children}</div>
        </div>
        <div className="auth-photo">
          <img src="/landing/farmer.jpg" alt="A grower with a crate of freshly harvested greens" />
        </div>
      </main>
    </div>
  );
}
