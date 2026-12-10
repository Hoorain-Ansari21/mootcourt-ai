import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page in MootCourt AI is per-user (behind login), so we render
  // dynamically on each request instead of using Cache Components.
  cacheComponents: false,
  // pdf parsing library is server-only and should not be bundled for the edge
  serverExternalPackages: ["unpdf"],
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
