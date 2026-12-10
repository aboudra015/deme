import { describe, expect, it } from "vitest";
import { initUIMotion } from "@/lib/ui-motion/ui-motion.js";
import { LOCALES, messages } from "@/i18n/messages";

describe("micro-interactions des pages publiques", () => {
  it("ne fait rien hors navigateur (rendu serveur) et renvoie une fonction de nettoyage", () => {
    const stop = initUIMotion({ cursor: true, backToTop: { label: "x" } });
    expect(typeof stop).toBe("function");
    expect(() => stop()).not.toThrow();
  });

  it("traduit le bouton retour en haut et le nom de chaque langue du menu", () => {
    for (const locale of LOCALES) {
      const common = messages[locale].common;
      expect(common.backToTop.length).toBeGreaterThan(0);
      for (const l of LOCALES) expect(common.localeNames[l].length).toBeGreaterThan(0);
    }
  });
});
