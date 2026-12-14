import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const isDev = process.env.NODE_ENV !== "production";

// Fotos de evolución: el navegador las lee y las sube directo al bucket privado de Cloudflare R2 con URLs firmadas,
// así que ese (y solo ese) origen se agrega a img-src y connect-src.
const storageOrigin = (() => {
  try {
    if (process.env.R2_ENDPOINT) return new URL(process.env.R2_ENDPOINT).origin;
    return process.env.R2_ACCOUNT_ID ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : "";
  } catch {
    return "";
  }
})();

// Next inyecta scripts inline (y el tema se aplica con uno propio), por eso 'unsafe-inline'.
// El resto se cierra: sin iframes ajenos, sin plugins, sin conexiones a otros orígenes.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${storageOrigin}`.trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${storageOrigin}${isDev ? " ws: wss:" : ""}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), geolocation=(), payment=(), microphone=(self)" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Permite abrir el dev server desde el celular por un túnel HTTPS (cloudflared) para probar la PWA y el push.
  allowedDevOrigins: ["*.trycloudflare.com", "192.168.0.9"],
  // Pin the workspace root (silences the lockfile-detection warning).
  turbopack: { root: import.meta.dirname },
  // The agent's behaviour lives in plain-text files the server reads at runtime
  // with `fs`. Make sure Next traces them into the serverless bundle.
  outputFileTracingIncludes: {
    "/**": ["./src/lib/agent/instructions.md", "./src/lib/agent/roles/*.md", "./src/lib/agent/scribe.md", "./src/lib/agent/especialidades/*.md"],
  },
};

export default withWorkflow(nextConfig);
