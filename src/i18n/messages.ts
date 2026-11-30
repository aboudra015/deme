/**
 * Textes de l'interface. Le français est la langue de référence : toute clé ajoutée ici
 * doit exister en français et en anglais (le type `Messages` l'impose).
 */
const fr = {
  meta: {
    title: "Demè — l'aide IT qui répond",
    description: "Service desk ITIL 4 pour les PME et structures d'Afrique de l'Ouest.",
  },
  common: {
    appName: "Demè",
    tagline: "L'aide IT qui répond.",
    login: "Se connecter",
    logout: "Se déconnecter",
    startTrial: "Essayer gratuitement 14 jours",
    language: "Langue",
  },
  home: {
    headline: "Votre support informatique, enfin simple.",
    lead: "Demè centralise les demandes de vos utilisateurs, suit vos délais de service et vous donne une vision claire de votre parc — en français, en FCFA, sur une simple connexion mobile.",
    noCard: "Sans carte bancaire. Prêt en 60 secondes.",
    features: [
      { title: "Tickets ITIL 4", text: "Incidents, demandes, problèmes et changements dans un seul outil." },
      { title: "Portail et WhatsApp", text: "Vos utilisateurs ouvrent et suivent leurs demandes là où ils sont." },
      { title: "Délais de service", text: "Engagements par priorité, alertes avant dépassement, tableaux de bord." },
    ],
  },
  auth: {
    signupTitle: "Créez l'espace de votre structure",
    signupLead: "14 jours d'essai gratuit avec toutes les fonctions.",
    loginTitle: "Connexion à Demè",
    organization: "Nom de la structure",
    name: "Votre nom",
    email: "Email professionnel",
    password: "Mot de passe (8 caractères minimum)",
    submitSignup: "Créer mon espace",
    submitLogin: "Se connecter",
    haveAccount: "Déjà un compte ?",
    noAccount: "Pas encore de compte ?",
    errors: {
      invalid: "Vérifiez les champs du formulaire.",
      email_taken: "Un compte existe déjà avec cet email.",
      credentials: "Email ou mot de passe incorrect.",
      unknown: "Une erreur est survenue. Réessayez dans un instant.",
    },
  },
  app: {
    welcome: "Bonjour {name}",
    trialLeft: "Essai gratuit : {days} jour(s) restant(s)",
    trialOver: "Votre essai est terminé",
    plan: "Offre",
    teams: "Équipes",
    categories: "Catégories",
    roleLabel: "Rôle",
    roles: { admin: "Administrateur", agent: "Agent", requester: "Demandeur" },
    plans: { trial: "Essai", free: "Gratuit", essentiel: "Essentiel", pro: "Pro", souverain: "Souverain" },
    nextUp: "Les tickets arrivent au prochain sprint. Votre espace est prêt : équipes et catégories sont configurées.",
  },
};

export type Messages = typeof fr;

const en: Messages = {
  meta: {
    title: "Demè — IT help, made simple",
    description: "ITIL 4 service desk for West African SMEs and organisations.",
  },
  common: {
    appName: "Demè",
    tagline: "IT help, made simple.",
    login: "Log in",
    logout: "Log out",
    startTrial: "Start your free 14-day trial",
    language: "Language",
  },
  home: {
    headline: "Your IT support, finally simple.",
    lead: "Demè brings your users' requests together, tracks your service levels and gives you a clear view of your assets — in French or English, priced in FCFA, on a simple mobile connection.",
    noCard: "No credit card. Ready in 60 seconds.",
    features: [
      { title: "ITIL 4 tickets", text: "Incidents, requests, problems and changes in one tool." },
      { title: "Portal and WhatsApp", text: "Your users open and follow their requests where they already are." },
      { title: "Service levels", text: "Targets by priority, alerts before breaches, dashboards." },
    ],
  },
  auth: {
    signupTitle: "Create your organisation's workspace",
    signupLead: "14-day free trial with every feature.",
    loginTitle: "Log in to Demè",
    organization: "Organisation name",
    name: "Your name",
    email: "Work email",
    password: "Password (at least 8 characters)",
    submitSignup: "Create my workspace",
    submitLogin: "Log in",
    haveAccount: "Already have an account?",
    noAccount: "No account yet?",
    errors: {
      invalid: "Please check the form fields.",
      email_taken: "An account already exists with this email.",
      credentials: "Incorrect email or password.",
      unknown: "Something went wrong. Please try again shortly.",
    },
  },
  app: {
    welcome: "Hello {name}",
    trialLeft: "Free trial: {days} day(s) left",
    trialOver: "Your trial has ended",
    plan: "Plan",
    teams: "Teams",
    categories: "Categories",
    roleLabel: "Role",
    roles: { admin: "Administrator", agent: "Agent", requester: "Requester" },
    plans: { trial: "Trial", free: "Free", essentiel: "Essentiel", pro: "Pro", souverain: "Souverain" },
    nextUp: "Tickets arrive in the next sprint. Your workspace is ready: teams and categories are set up.",
  },
};

export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "fr";

export const messages: Record<Locale, Messages> = { fr, en };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/** Remplace les {variables} d'un texte. */
export function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? `{${key}}`));
}
