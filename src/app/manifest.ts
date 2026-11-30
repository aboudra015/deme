import type { MetadataRoute } from "next";
import { getMessages } from "@/i18n/server";

/** Manifeste de l'application installable (écran d'accueil du téléphone). */
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const { locale, t } = await getMessages();
  return {
    name: t.meta.title,
    short_name: t.common.appName,
    description: t.meta.description,
    lang: locale,
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#0f766e",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [{ name: t.nav.newTicket, url: "/app/tickets/new", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] }],
  };
}
