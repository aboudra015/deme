/**
 * Envoi d'emails. Pilote choisi par MAIL_DRIVER :
 * - « log »      (défaut) : écrit l'email dans la console — développement et essai sans configuration ;
 * - « postmark » : API Postmark (POSTMARK_SERVER_TOKEN, MAIL_FROM) ;
 * - « memory »   : garde les emails en mémoire — tests.
 * Un échec d'envoi n'interrompt jamais l'action de l'utilisateur : il est journalisé.
 */
export type Mail = {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
};

export const sentMails: Mail[] = [];

function driver(): "log" | "postmark" | "memory" {
  const d = process.env.MAIL_DRIVER;
  return d === "postmark" || d === "memory" ? d : "log";
}

async function sendWithPostmark(mail: Mail) {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  const from = process.env.MAIL_FROM;
  if (!token || !from) throw new Error("POSTMARK_SERVER_TOKEN et MAIL_FROM sont requis");
  const res = await fetch("https://api.postmarkapp.com/email", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Postmark-Server-Token": token,
    },
    body: JSON.stringify({
      From: from,
      To: mail.to,
      Subject: mail.subject,
      TextBody: mail.text,
      ReplyTo: mail.replyTo,
      Headers: Object.entries(mail.headers ?? {}).map(([Name, Value]) => ({ Name, Value })),
      MessageStream: "outbound",
    }),
  });
  if (!res.ok) throw new Error(`Postmark ${res.status} : ${await res.text()}`);
}

export async function sendMail(mail: Mail): Promise<boolean> {
  try {
    switch (driver()) {
      case "memory":
        sentMails.push(mail);
        break;
      case "postmark":
        await sendWithPostmark(mail);
        break;
      default:
        console.info(`[email] → ${mail.to} | ${mail.subject}\n${mail.text}\n`);
    }
    return true;
  } catch (err) {
    console.error("Échec d'envoi d'email", err);
    return false;
  }
}

/** URL publique de l'application (liens dans les emails). */
export function appUrl(path = ""): string {
  const base = (process.env.APP_URL || process.env.BETTER_AUTH_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000").replace(/\/$/, "");
  return `${base}${path}`;
}

/**
 * Adresse de support d'une structure, si la réception d'emails est configurée.
 * INBOUND_EMAIL_ADDRESS = adresse de réception Postmark, ex. « a1b2c3@inbound.postmarkapp.com » ;
 * chaque structure reçoit « a1b2c3+<slug>@inbound.postmarkapp.com ».
 */
export function supportAddress(slug: string): string | undefined {
  const base = process.env.INBOUND_EMAIL_ADDRESS;
  if (!base || !base.includes("@")) return undefined;
  const [local, domain] = base.split("@");
  return `${local}+${slug}@${domain}`;
}
