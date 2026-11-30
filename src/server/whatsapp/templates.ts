/**
 * Textes des messages WhatsApp (courts, sans mise en forme lourde : lus sur téléphone).
 * Variables entre accolades. Le modèle Meta à faire approuver (catégorie « utilité ») est décrit dans
 * `docs/decisions/0008` : « Demè — ticket {{1}} : {{2}} ».
 */
type Locale = "fr" | "en";

const T = {
  fr: {
    unknownNumber:
      "Bonjour 👋 Ce numéro n'est relié à aucun compte Demè.\nConnectez-vous à Demè, ouvrez « Mon profil » et suivez les étapes « WhatsApp » pour relier votre numéro.",
    notIncluded: "L'offre de votre structure n'inclut pas les demandes par WhatsApp. Utilisez le portail Demè ou l'email.",
    verified: "✅ Votre numéro est relié à Demè ({tenant}).\nÉcrivez-nous ici pour signaler un problème ou faire une demande.",
    phoneTaken: "Ce numéro est déjà relié à un autre compte Demè. Contactez votre administrateur.",
    codeInvalid: "Ce code n'est pas valide ou a expiré. Générez-en un nouveau dans « Mon profil » sur Demè.",
    created: "📝 Ticket #{number} créé : {title}\nUn agent vous répondra ici. Vous pouvez envoyer d'autres détails, photos ou messages vocaux.",
    unsupported: "Ce type de message n'est pas pris en charge. Envoyez du texte, une photo, un document ou un message vocal.",
    ticketClosed: "Le ticket #{number} est clôturé. Votre message a ouvert un nouveau ticket.",
    surveyAsk: "\n\n⭐ Comment s'est passée l'intervention ? Répondez par un chiffre de 1 (mauvais) à 5 (excellent).",
    surveyThanks: "Merci pour votre note ({rating}/5) ! 🙏",
    // Notifications (même nom que les modèles email)
    staffReply: "💬 Ticket #{number} — {author} :\n{body}",
    resolved: "✅ Ticket #{number} résolu : {title}\nSi le problème persiste, répondez simplement à ce message.{survey}",
    assigned: "📌 Ticket #{number} ({priority}) vous est affecté : {title}\n{url}",
    requesterReply: "💬 Ticket #{number} — {author} :\n{body}\n{url}",
    approvalRequested: "🖊️ Votre accord est demandé pour le ticket #{number} : {title}\n{url}",
    approved: "👍 Votre demande #{number} a été approuvée par {author}.",
    rejected: "⛔ Votre demande #{number} a été refusée par {author} : {body}",
  },
  en: {
    unknownNumber:
      "Hello 👋 This number isn't linked to a Demè account.\nSign in to Demè, open “My profile” and follow the “WhatsApp” steps to link your number.",
    notIncluded: "Your organisation's plan doesn't include WhatsApp requests. Please use the Demè portal or email.",
    verified: "✅ Your number is now linked to Demè ({tenant}).\nWrite to us here to report a problem or make a request.",
    phoneTaken: "This number is already linked to another Demè account. Please contact your administrator.",
    codeInvalid: "This code is invalid or has expired. Generate a new one in “My profile” on Demè.",
    created: "📝 Ticket #{number} created: {title}\nAn agent will reply here. You can send more details, photos or voice notes.",
    unsupported: "This type of message isn't supported. Send text, a photo, a document or a voice note.",
    ticketClosed: "Ticket #{number} is closed. Your message opened a new ticket.",
    surveyAsk: "\n\n⭐ How did it go? Reply with a number from 1 (poor) to 5 (excellent).",
    surveyThanks: "Thanks for your rating ({rating}/5)! 🙏",
    staffReply: "💬 Ticket #{number} — {author}:\n{body}",
    resolved: "✅ Ticket #{number} resolved: {title}\nIf the problem persists, just reply to this message.{survey}",
    assigned: "📌 Ticket #{number} ({priority}) is assigned to you: {title}\n{url}",
    requesterReply: "💬 Ticket #{number} — {author}:\n{body}\n{url}",
    approvalRequested: "🖊️ Your approval is requested for ticket #{number}: {title}\n{url}",
    approved: "👍 Your request #{number} was approved by {author}.",
    rejected: "⛔ Your request #{number} was rejected by {author}: {body}",
  },
} as const;

export type WaTemplateName = keyof (typeof T)["fr"];
/** Notifications de ticket relayées sur WhatsApp (les autres restent par email). */
export const WA_NOTIFICATIONS = ["staffReply", "resolved", "assigned", "requesterReply", "approvalRequested", "approved", "rejected"] as const;
export type WaNotification = (typeof WA_NOTIFICATIONS)[number];

export function waText(locale: Locale, name: WaTemplateName, vars: Record<string, string | number> = {}): string {
  return T[locale][name].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}
