import type { Locale } from "@/i18n/messages";

/**
 * Modèles d'emails (texte brut : léger, lisible partout, bien délivré).
 * Le sujet porte toujours « [#n] » : c'est ce repère qui rattache une réponse par email au bon ticket.
 */
type Vars = Record<string, string | number>;
type Template = { subject: string; text: string };

const T: Record<Locale, Record<string, Template>> = {
  fr: {
    invitation: {
      subject: "{tenant} vous invite sur Demè",
      text: "Bonjour {name},\n\n{inviter} vous invite à rejoindre l'espace support de {tenant} sur Demè.\n\nActivez votre compte (lien valable 7 jours) :\n{url}\n\nL'équipe Demè",
    },
    ticketCreated: {
      subject: "[#{number}] Demande enregistrée : {title}",
      text: "Bonjour {name},\n\nVotre demande #{number} « {title} » a bien été enregistrée par {tenant}.\nVous serez informé(e) de son avancement.\n\nPour ajouter une précision, répondez simplement à cet email.\nSuivre la demande : {url}",
    },
    assigned: {
      subject: "[#{number}] Ticket affecté : {title}",
      text: "Bonjour {name},\n\nLe ticket #{number} « {title} » vous a été affecté (priorité {priority}).\n\nOuvrir le ticket : {url}",
    },
    staffReply: {
      subject: "[#{number}] Nouvelle réponse : {title}",
      text: "Bonjour {name},\n\n{author} a répondu à votre demande #{number} :\n\n{body}\n\n—\nRépondez directement à cet email pour continuer l'échange.\nSuivre la demande : {url}",
    },
    requesterReply: {
      subject: "[#{number}] Message du demandeur : {title}",
      text: "Bonjour {name},\n\n{author} a écrit sur le ticket #{number} :\n\n{body}\n\nOuvrir le ticket : {url}",
    },
    approvalRequested: {
      subject: "[#{number}] Votre accord est demandé : {title}",
      text: "Bonjour {name},\n\n{requester} demande « {title} » (#{number}). Votre accord est nécessaire avant le traitement.\n\nApprouver ou refuser : {url}",
    },
    approved: {
      subject: "[#{number}] Demande approuvée : {title}",
      text: "Bonjour {name},\n\nVotre demande #{number} « {title} » a été approuvée. Elle est maintenant prise en charge par l'équipe support.\n\nSuivre la demande : {url}",
    },
    rejected: {
      subject: "[#{number}] Demande refusée : {title}",
      text: "Bonjour {name},\n\nVotre demande #{number} « {title} » a été refusée par {author}.\nMotif : {body}\n\nSuivre la demande : {url}",
    },
    slaWarning: {
      subject: "[#{number}] ⚠ Échéance proche ({kind}) : {title}",
      text: "Bonjour {name},\n\nLe ticket #{number} « {title} » (priorité {priority}) atteint 75 % de son délai de {kind}.\nÉchéance : {due}.\n\nOuvrir le ticket : {url}",
    },
    slaBreached: {
      subject: "[#{number}] ⛔ Délai dépassé ({kind}) : {title}",
      text: "Bonjour {name},\n\nLe délai de {kind} du ticket #{number} « {title} » (priorité {priority}) est dépassé depuis {due}.\nAgent affecté : {assignee}.\n\nOuvrir le ticket : {url}",
    },
    resolved: {
      subject: "[#{number}] Demande résolue : {title}",
      text: "Bonjour {name},\n\nVotre demande #{number} « {title} » est indiquée comme résolue.\nSi le problème persiste, répondez à cet email : le ticket sera rouvert.\n\nSuivre la demande : {url}{survey}",
    },
  },
  en: {
    invitation: {
      subject: "{tenant} invites you to Demè",
      text: "Hello {name},\n\n{inviter} invites you to join {tenant}'s support workspace on Demè.\n\nActivate your account (link valid for 7 days):\n{url}\n\nThe Demè team",
    },
    ticketCreated: {
      subject: "[#{number}] Request received: {title}",
      text: "Hello {name},\n\nYour request #{number} \"{title}\" has been received by {tenant}.\nYou will be kept informed of its progress.\n\nTo add details, simply reply to this email.\nFollow the request: {url}",
    },
    assigned: {
      subject: "[#{number}] Ticket assigned: {title}",
      text: "Hello {name},\n\nTicket #{number} \"{title}\" has been assigned to you (priority {priority}).\n\nOpen the ticket: {url}",
    },
    staffReply: {
      subject: "[#{number}] New reply: {title}",
      text: "Hello {name},\n\n{author} replied to your request #{number}:\n\n{body}\n\n—\nReply to this email to continue the conversation.\nFollow the request: {url}",
    },
    requesterReply: {
      subject: "[#{number}] Message from the requester: {title}",
      text: "Hello {name},\n\n{author} wrote on ticket #{number}:\n\n{body}\n\nOpen the ticket: {url}",
    },
    approvalRequested: {
      subject: "[#{number}] Your approval is needed: {title}",
      text: "Hello {name},\n\n{requester} requests \"{title}\" (#{number}). Your approval is needed before work starts.\n\nApprove or reject: {url}",
    },
    approved: {
      subject: "[#{number}] Request approved: {title}",
      text: "Hello {name},\n\nYour request #{number} \"{title}\" was approved. The support team is now handling it.\n\nFollow the request: {url}",
    },
    rejected: {
      subject: "[#{number}] Request rejected: {title}",
      text: "Hello {name},\n\nYour request #{number} \"{title}\" was rejected by {author}.\nReason: {body}\n\nFollow the request: {url}",
    },
    slaWarning: {
      subject: "[#{number}] ⚠ Deadline approaching ({kind}): {title}",
      text: "Hello {name},\n\nTicket #{number} \"{title}\" (priority {priority}) has used 75% of its {kind} time.\nDue: {due}.\n\nOpen the ticket: {url}",
    },
    slaBreached: {
      subject: "[#{number}] ⛔ Deadline missed ({kind}): {title}",
      text: "Hello {name},\n\nThe {kind} deadline of ticket #{number} \"{title}\" (priority {priority}) was missed at {due}.\nAssigned agent: {assignee}.\n\nOpen the ticket: {url}",
    },
    resolved: {
      subject: "[#{number}] Request resolved: {title}",
      text: "Hello {name},\n\nYour request #{number} \"{title}\" has been marked as resolved.\nIf the problem persists, reply to this email and the ticket will be reopened.\n\nFollow the request: {url}{survey}",
    },
  },
};

export type TemplateName = keyof (typeof T)["fr"];

export function render(locale: Locale, name: TemplateName, vars: Vars): Template {
  const tpl = T[locale][name];
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
  return { subject: fill(tpl.subject), text: fill(tpl.text) };
}
