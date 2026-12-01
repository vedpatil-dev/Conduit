import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  output: "standalone",
  // Pin standalone output tracing to the frontend root because monorepo/parent lockfiles otherwise nest server.js deep under user directories.
  // Keeping server.js at .next/standalone/server.js ensures static assets and public files resolve reliably in dist and Docker builds.
  outputFileTracingRoot: path.join(__dirname),
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.API_URL || "http://127.0.0.1:8080"}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
