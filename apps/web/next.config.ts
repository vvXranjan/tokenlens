import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // packages/core ships TypeScript source, so Next compiles it.
  transpilePackages: ["@tokenlens/core"],
};

export default nextConfig;
