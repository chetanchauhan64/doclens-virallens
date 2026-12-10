import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@doclens/shared"],
  poweredByHeader: false,
  experimental: { cpus: 2 },
};

export default config;
