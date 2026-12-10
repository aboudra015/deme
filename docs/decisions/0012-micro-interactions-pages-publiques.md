# 0012 — Micro-interactions sur les pages publiques

Date : 2026-12-10 · Statut : accepté

## Contexte

Les pages vues avant connexion (accueil, connexion, inscription, invitation, enquête de satisfaction, page d'état)
sont la vitrine de Demè. On veut les rendre plus vivantes (bouton magnétique, halo, cartes inclinables, apparition
au défilement, barre collante, retour visuel, menu déroulant, curseur, défilement doux, retour en haut) sans trahir
la règle de légèreté (pages rapides en 3G) ni gêner la saisie dans l'espace de travail.

## Décision

- **Un script maison sans dépendance** (`src/lib/ui-motion/`, ~3,5 Ko gzip) plutôt qu'une bibliothèque d'animation
  (Framer Motion, GSAP, Lenis : 30 à 60 Ko). Les effets sont déclarés par des attributs `data-um-*` ; le script se
  rebranche seul sur le contenu rendu après coup (MutationObserver).
- **Pages publiques seulement** : `<UIMotion />` n'est monté que sur ces pages et `SiteHeader` n'active la barre
  collante et le menu de langue que avec `motion`. L'espace `/app` reste inchangé : le curseur personnalisé ou
  l'inclinaison n'ont rien à faire dans un écran de saisie de tickets.
- **Défilement doux natif** (`scroll-behavior` + `scrollIntoView`) et non une inertie simulée en JavaScript : moins
  lourd et sans casser le défilement au clavier ni les lecteurs d'écran.
- **Accessibilité** : tout est coupé avec `prefers-reduced-motion` ; curseur, aimant, inclinaison et halo ne
  s'activent qu'avec une souris (`pointer: fine`) ; curseur natif rendu sur les champs de saisie ; menu déroulant au
  clavier (↓, ↑, Échap) avec `aria-expanded` ; sans JavaScript, les boutons de langue d'origine restent disponibles
  (`<noscript>`).
- **Textes** : libellés du bouton retour en haut et noms des langues dans `src/i18n/messages.ts` (règle n° 5).
