import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Image Docker (offre Souverain) : serveur autonome avec le strict nécessaire de node_modules.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  experimental: {
    // Pièces jointes : 3 fichiers de 5 Mo maximum par envoi, plus la marge du multipart.
    serverActions: { bodySizeLimit: "16mb" },
    // Réseau instable (3G) : navigation et actions serveur mises en attente puis renvoyées au retour du réseau.
    useOffline: true,
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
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
