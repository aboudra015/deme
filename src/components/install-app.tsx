"use client";

import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** Bouton « Installer » (Android, ordinateur) ; consigne pour iPhone, où l'installation passe par Partager. */
export function InstallApp({ t }: { t: { install: string; iosHint: string; installed: string } }) {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvent(e as InstallEvent);
    };
    const onInstalled = () => setInstalled(true);
    // Lecture de l'environnement du navigateur, disponible seulement après le montage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInstalled(standalone);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) return <p className="text-sm font-medium text-emerald-700">{t.installed}</p>;
  if (event)
    return (
      <button
        type="button"
        onClick={async () => {
          await event.prompt();
          if ((await event.userChoice).outcome === "accepted") setInstalled(true);
          setEvent(null);
        }}
        className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800"
      >
        {t.install}
      </button>
    );
  return ios ? <p className="text-sm text-slate-600">{t.iosHint}</p> : null;
}
