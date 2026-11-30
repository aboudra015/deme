"use client";

import { useOffline } from "next/offline";

/** Bandeau affiché quand le réseau coupe ; Next.js renvoie les actions en attente au retour de la connexion. */
export function OfflineBanner({ text }: { text: string }) {
  const offline = useOffline();
  if (!offline) return null;
  return (
    <div role="status" data-testid="offline-banner" className="sticky top-0 z-10 bg-amber-500 px-4 py-2 text-center text-sm font-medium text-amber-950">
      {text}
    </div>
  );
}
