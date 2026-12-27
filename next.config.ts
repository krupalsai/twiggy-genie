import type { NextConfig } from "next";

// Security headers for every response. The CSP is deliberately strict about
// what can frame, script and submit (frame-ancestors none, object-src none,
// base-uri self, form-action self) while allowing the inline styles and the
// inline bootstrap script Next.js emits, and same-origin fetches for the chat
// stream. Food photos on /browse are free-licensed Wikimedia Commons images,
// so img-src allows upload.wikimedia.org only (no other external hosts).
// Tighten to a nonce if a middleware is ever added.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://upload.wikimedia.org",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // microphone=(self): voice ordering (ChatDock getUserMedia) needs the
    // mic on our own origin. microphone=() disables it for every origin,
    // so Chrome rejects instantly and never shows a permission prompt.
    value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
