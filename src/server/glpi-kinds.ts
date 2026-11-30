/** Types d'objets GLPI importables (partagé avec l'interface, sans dépendance serveur). */
export const GLPI_KINDS = ["computer", "monitor", "printer", "network", "phone", "software"] as const;
export type GlpiKind = (typeof GLPI_KINDS)[number];
