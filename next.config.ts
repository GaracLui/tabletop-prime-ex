import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // R48 security sweep: src typechecks clean (qa/skills/examples live outside
  // the app's tsconfig project scope via tsconfig "exclude"), so build-time
  // type errors are a real signal again — stop masking them.
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  // R48 security sweep — safe baseline headers on every response:
  // - nosniff: never MIME-guess user-influenced responses (CSV exports).
  // - Referrer-Policy: URLs can carry ?passcode= (the download fallback);
  //   never leak full URLs cross-origin.
  // - Permissions-Policy: the app uses no powerful browser features.
  //
  // R56 — the Content-Security-Policy moved OUT of this static list into
  // src/proxy.ts (CSP v2): a per-request CSPRNG nonce for scripts +
  // 'strict-dynamic', minted and mirrored on every request. A static header
  // here could not carry a per-request nonce, and shipping the old v1 policy
  // alongside v2 would create two ENFORCED policies (browsers require every
  // resource to satisfy both) — v2 is strictly stronger, so v1 would be dead
  // weight at best and a footgun at worst. See src/proxy.ts for the rationale.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
