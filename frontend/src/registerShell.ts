export function registerShell() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]');
  if (!entry) return;

  const sheets = document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="/assets/"]');
  const worker = new URL("/sw.js", window.location.origin);
  worker.searchParams.append("asset", new URL(entry.src).pathname);
  for (const sheet of sheets) worker.searchParams.append("asset", new URL(sheet.href).pathname);
  void navigator.serviceWorker.register(worker).catch(() => {
    // Shopping and sign-in remain available online even if shell installation fails.
  });
}
