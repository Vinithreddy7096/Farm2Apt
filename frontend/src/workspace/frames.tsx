import type { ReactNode } from "react";
import "./workspace.css";

export function Brand() {
  return (
    <a href="/" className="workspace-brand">
      <img src="/icon.svg" alt="" width="38" height="38" />
      Farm2Apartment
    </a>
  );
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
