import nodemailer from "nodemailer";

export type Mail = { to: string; subject: string; text: string };
export type Mailer = { send(mail: Mail): Promise<void> };

export function mailerFromEnv(): Mailer {
  const url = process.env.SMTP_URL;
  if (!url) {
    return { async send(mail) { console.log(`[email not configured] to=${mail.to} subject=${mail.subject}`); } };
  }
  const transport = nodemailer.createTransport(url);
  const from = process.env.MAIL_FROM ?? "SOP Hub <no-reply@sophub.test>";
  return { async send(mail) { await transport.sendMail({ from, ...mail }); } };
}
