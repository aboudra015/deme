"use client";

import { useEffect } from "react";
import { initUIMotion } from "@/lib/ui-motion/ui-motion.js";
import "@/lib/ui-motion/ui-motion.css";

/**
 * Micro-interactions des pages publiques (accueil, connexion, inscription, invitation, enquête, page d'état) :
 * bouton magnétique, halo, cartes inclinables, apparition au défilement, barre collante, retour visuel,
 * menu déroulant, curseur, défilement doux et retour en haut. Jamais dans l'espace /app.
 * Script sans dépendance (~3,5 Ko gzip) ; coupé au doigt et avec prefers-reduced-motion.
 */
export function UIMotion({ backToTopLabel }: { backToTopLabel: string }) {
  useEffect(() => initUIMotion({ cursor: true, backToTop: { label: backToTopLabel } }), [backToTopLabel]);
  return null;
}
