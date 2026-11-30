import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Pièces jointes : 3 fichiers de 5 Mo maximum par envoi, plus la marge du multipart.
    serverActions: { bodySizeLimit: "16mb" },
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
