// Sends one plain text email through a mail server. It only ever writes to the address in the settings.
import nodemailer from 'nodemailer';

export const isEmail = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$/.test(s);
const HERE = ['localhost', '127.0.0.1', '::1'];

export function createMailer({ host, port, username, password, from, to, secure = true, timeoutMs = 15000 }) {
  const server = nodemailer.createTransport({
    host, port, secure: port === 465,
    // The password and the message only travel locked, except to a mail server on this computer or when the settings say so.
    requireTLS: secure && port !== 465 && !HERE.includes(host),
    auth: username ? { user: username, pass: password } : undefined,
    connectionTimeout: timeoutMs, greetingTimeout: timeoutMs, socketTimeout: timeoutMs, disableFileAccess: true, disableUrlAccess: true,
  });
  return ({ replyTo, subject, text }) => server.sendMail({ from, to, replyTo, subject, text, textEncoding: 'base64' });
}
