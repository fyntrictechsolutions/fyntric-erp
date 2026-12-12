import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The installed app checks for a new service worker on every launch.
  // OAuth discovery for the Claude connector (/api/mcp). The routes live under /api; these give them their standard addresses.
  async rewrites() {
    return [
      { source: "/.well-known/oauth-protected-resource/:path*", destination: "/api/mcp/oauth/resource" },
      { source: "/.well-known/oauth-authorization-server/:path*", destination: "/api/mcp/oauth/server" },
    ];
  },
  async headers() {
    return [{ source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
