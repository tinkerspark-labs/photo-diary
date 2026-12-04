import nodemailer from 'nodemailer';

/**
 * Sending email (remote access R2). Settings come only from environment variables (G-17): `SMTP_HOST`, `SMTP_PORT`,
 * `SMTP_USER`, `SMTP_PASSWORD` and `MAIL_FROM`. With none set there is no mailer, and everything about email is
 * left out of the app.
 */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export function mailerFromEnv(
  env: Record<string, string | undefined> = process.env,
): Mailer | undefined {
  const host = (env.SMTP_HOST ?? '').trim();
  if (!host) return undefined;
  const user = (env.SMTP_USER ?? '').trim();
  const pass = env.SMTP_PASSWORD ?? '';
  const from = (env.MAIL_FROM ?? '').trim();
  if (!user || !pass || !from)
    throw new Error('Emailing needs SMTP_USER, SMTP_PASSWORD and MAIL_FROM as well as SMTP_HOST.');
  const port = Number(env.SMTP_PORT) || 465;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // 465 is encrypted from the start; 587 starts plain and upgrades
    requireTLS: port !== 465,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(mail) {
      await transport.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}

const sign = '\n\nPhoto Diary';

export const codeMail = (to: string, code: string, purpose: 'verify' | 'recover'): Mail =>
  purpose === 'verify'
    ? {
        to,
        subject: 'Your Photo Diary code',
        text:
          `Your code to confirm this email address is ${code}.\n\nType it into Photo Diary within 10 minutes. ` +
          `If you didn’t ask for this, you can ignore this email.${sign}`,
      }
    : {
        to,
        subject: 'Your Photo Diary password code',
        text:
          `Your code to choose a new password is ${code}.\n\nType it into Photo Diary within 10 minutes. ` +
          `If you didn’t ask for this, you can ignore this email: your password hasn’t changed.${sign}`,
      };

export const passwordChangedMail = (to: string, name: string): Mail => ({
  to,
  subject: 'Your Photo Diary password was changed',
  text:
    `The password for ${name} was just changed with an emailed code, and every device was logged out.\n\n` +
    `If that was you, there’s nothing to do. If it wasn’t, tell the admin straight away.${sign}`,
});

export const newDeviceMail = (to: string, name: string, ip: string, when: string): Mail => ({
  to,
  subject: 'A new sign-in to Photo Diary',
  text:
    `Someone logged in as ${name} on a device that hasn’t been used before (from address ${ip}) at ${when}.\n\n` +
    `If that was you, there’s nothing to do. If it wasn’t, change your password and tell the admin.${sign}`,
});

export const addressChangeAskedMail = (to: string, name: string, newEmail: string): Mail => ({
  to,
  subject: 'Photo Diary: a new email address was added',
  text:
    `Someone logged in as ${name} asked to use ${newEmail} as the email address for this account. ` +
    `Until a code sent there is typed in, this address stays the one that is used.\n\n` +
    `If that wasn’t you, change your password and tell the admin.${sign}`,
});

export const addressChangedMail = (to: string, name: string, newEmail: string): Mail => ({
  to,
  subject: 'Photo Diary: your email address was changed',
  text:
    `The email address for ${name} is now ${newEmail}. Codes will go there from now on.\n\n` +
    `If that wasn’t you, tell the admin straight away.${sign}`,
});

export const authenticatorOnMail = (to: string, name: string): Mail => ({
  to,
  subject: 'Photo Diary: an authenticator app was set up',
  text:
    `An authenticator app was just set up for ${name}. From now on a 6-digit code from it is needed to log in.\n\n` +
    `If that wasn’t you, tell the admin straight away: they can clear it at home.${sign}`,
});
