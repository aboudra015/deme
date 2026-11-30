"use client";

import { useState } from "react";

type Item = { id: string; title: string; text: string; statusLabel: string | null };

/**
 * Choix d'une réponse type : le texte (variables déjà remplacées) remplit la zone de commentaire,
 * modifiable avant l'envoi. Le changement de statut éventuel est relu côté serveur à l'envoi.
 */
export function CannedPicker({ items, targetId, t }: { items: Item[]; targetId: string; t: { pick: string; willSet: string } }) {
  const [chosen, setChosen] = useState<Item | null>(null);
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <select
        aria-label={t.pick}
        defaultValue=""
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 sm:max-w-sm"
        onChange={(e) => {
          const item = items.find((i) => i.id === e.target.value) ?? null;
          setChosen(item);
          const area = document.getElementById(targetId) as HTMLTextAreaElement | null;
          if (area && item) {
            area.value = item.text;
            area.focus();
          }
        }}
      >
        <option value="">{t.pick}</option>
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {i.title}
          </option>
        ))}
      </select>
      <input type="hidden" name="cannedId" value={chosen?.id ?? ""} />
      {chosen?.statusLabel ? <p className="text-xs font-medium text-amber-700">{t.willSet.replace("{status}", chosen.statusLabel)}</p> : null}
    </div>
  );
}
