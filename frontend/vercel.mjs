const backendOrigin = process.env.RENDER_BACKEND_ORIGIN;

function apiRewrites(origin) {
  if (!origin) return [];
  const url = new URL(origin);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("RENDER_BACKEND_ORIGIN must be an HTTPS origin without a path or credentials.");
  }
  return [{ source: "/api/:path*", destination: url.origin + "/api/:path*" }];
}

export const config = {
  framework: "vite",
  buildCommand: "npm run build",
  outputDirectory: "dist",
  rewrites: apiRewrites(backendOrigin),
};
