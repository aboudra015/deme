"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

/** Propose des articles de la base de connaissances pendant la saisie du titre d'un ticket. */
export function KbSuggestions({ inputName, label }: { inputName: string; label: string }) {
  const [items, setItems] = useState<{ id: string; title: string }[]>([]);

  useEffect(() => {
    const input = document.querySelector<HTMLInputElement>(`input[name="${inputName}"]`);
    if (!input) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const onInput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value.trim();
        if (q.length < 4) return setItems([]);
        controller?.abort();
        controller = new AbortController();
        try {
          const res = await fetch(`/app/kb/suggest?q=${encodeURIComponent(q)}`, { signal: controller.signal });
          if (res.ok) setItems(await res.json());
        } catch {
          /* requête annulée ou réseau indisponible : pas de suggestion */
        }
      }, 400);
    };
    input.addEventListener("input", onInput);
    return () => {
      input.removeEventListener("input", onInput);
      clearTimeout(timer);
      controller?.abort();
    };
  }, [inputName]);

  if (items.length === 0) return null;
  return (
    <div data-testid="kb-suggestions" className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm">
      <p className="font-medium text-teal-900">{label}</p>
      <ul className="mt-1 list-disc pl-5">
        {items.map((a) => (
          <li key={a.id}>
            <Link href={`/app/kb/${a.id}`} target="_blank" className="text-teal-800 underline">
              {a.title}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
