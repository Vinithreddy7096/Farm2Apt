/** The Farm2Apartment logo: leaf-and-apartment mark with the wordmark, linking home. */
export default function Logo({ small = false, className = "" }: { small?: boolean; className?: string }) {
  return (
    <a href="/" className={`f2a-logo${small ? " f2a-logo--small" : ""} ${className}`.trim()}>
      <img src="/brand/logo-mark.png" alt="" width="213" height="199" />
      <span className="f2a-logo-word">Farm<span className="f2a-logo-two">2</span>Apartment</span>
    </a>
  );
}
