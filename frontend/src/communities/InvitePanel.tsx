import { useState } from "react";
import QrCode from "../brand/QrCode";
import type { StaffCommunityDetails } from "./community";
import "./invitePoster.css";

/** Prints only the poster: the class scopes the print styles so other pages still print normally. */
function printPoster() {
  const root = document.documentElement;
  root.classList.add("printing-poster");
  window.addEventListener("afterprint", () => root.classList.remove("printing-poster"), { once: true });
  window.print();
}

function grouped(code: string) {
  return code.slice(0, 4) + "-" + code.slice(4);
}

/** The apartment's invitation code, its join link, and a lobby QR poster ready to print. */
export default function InvitePanel({ apartment, busy, onNewCode }: {
  apartment: StaffCommunityDetails;
  busy: boolean;
  onNewCode: () => Promise<boolean> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/join-community?code=${apartment.join_code}`;
  return (
    <section className="intake-card community-section invite-panel" aria-labelledby={`invite-${apartment.id}`}>
      <h3 id={`invite-${apartment.id}`}>Resident invitations</h3>
      <p className="intake-muted">Residents scan the lobby poster or type this code to join {apartment.name}. You still approve each flat.</p>
      <dl className="invite-facts">
        <div><dt>Invitation code</dt><dd className="invite-code">{grouped(apartment.join_code)}</dd></div>
        <div><dt>Join link</dt><dd><a href={link}>{link}</a></dd></div>
      </dl>
      <div className="intake-actions">
        <button type="button" className="intake-outline" disabled={busy} onClick={() => {
          void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false));
        }}>{copied ? "Link copied" : "Copy join link"}</button>
        <button type="button" disabled={busy} onClick={printPoster}>Print lobby poster</button>
        {confirming ? (
          <>
            <button type="button" className="intake-danger" disabled={busy} onClick={() => { setConfirming(false); void onNewCode(); }}>
              Confirm new code
            </button>
            <button type="button" className="intake-outline" disabled={busy} onClick={() => setConfirming(false)}>Keep current code</button>
          </>
        ) : (
          <button type="button" className="intake-outline" disabled={busy} onClick={() => setConfirming(true)}>Issue new code</button>
        )}
      </div>
      {confirming && <p className="intake-review">A new code stops the current code and every printed poster from working. Print and replace the posters afterwards.</p>}

      {/* On screen this is a preview; when printing, it is the only thing on the page. */}
      <figure className="lobby-poster" aria-label="Lobby poster preview">
        <img className="lobby-poster-logo" src="/brand/logo-mark.png" alt="" />
        <p className="lobby-poster-brand">Farm<span>2</span>Apartment</p>
        <h4>Fresh farm produce for {apartment.name}</h4>
        <p className="lobby-poster-lede">Scan to join your apartment community and order fresh fruits and vegetables from farms near the city.</p>
        <QrCode text={link} label={`Join QR code for ${apartment.name}`} className="lobby-poster-qr" />
        <p className="lobby-poster-code">Or enter code <strong>{grouped(apartment.join_code)}</strong></p>
        <p className="lobby-poster-url">at {window.location.host}/join-community</p>
      </figure>
    </section>
  );
}
