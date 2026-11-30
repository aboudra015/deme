"use client";

import { useEffect, useState } from "react";

/**
 * Clé unique de l'envoi d'un formulaire : si la requête est rejouée (réseau 3G coupé puis rétabli, double clic),
 * le serveur reconnaît la clé et ne crée pas de doublon. Générée dans le navigateur, une fois par affichage.
 */
export function SubmissionKey() {
  const [key, setKey] = useState("");
  // Généré après le montage pour que le rendu serveur et le rendu client restent identiques.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setKey(crypto.randomUUID()), []);
  return <input type="hidden" name="submissionKey" value={key} />;
}
