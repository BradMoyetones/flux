import path from "node:path";
import type { NextConfig } from "next";

// Security headers on every response, as in the Crater Core sites. Inline scripts stay allowed: the pages are static and a
// per-request nonce would force rendering them every time.
const dev = process.env.NODE_ENV === "development";
const CSP = {
  "default-src": "'self'",
  "script-src": `'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src": "'self' 'unsafe-inline'",
  "img-src": "'self' data: blob:",
  "font-src": "'self' data:",
  "connect-src": `'self'${dev ? " ws:" : ""}`,
  "frame-ancestors": "'self'",
  "form-action": "'self'",
  "base-uri": "'self'",
  "object-src": "'none'",
};

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: Object.entries(CSP).map(([k, v]) => `${k} ${v}`).join("; ") },
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "geolocation=(), camera=(), microphone=(), payment=(), usb=()" },
      ],
    },
  ],
  cacheComponents: true,
  // The release notes live in apps/desktop/releases: trace from the monorepo root so they ship with the server, with the
  // fonts of the share images (drawn on request, they read both from disk)
  outputFileTracingRoot: path.join(process.cwd(), "../.."),
  outputFileTracingIncludes: { "/**": ["../desktop/releases/*.md", "./src/fonts/og/*"] },
};

export default config;
