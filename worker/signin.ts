// Signing in with a code sent by email. There are no passwords, and an account begins with its first sign-in.
import { type Env, Refused } from './env.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const CODE_LASTS = 10 * MINUTE, SESSION_LASTS = 365 * DAY, TRIES = 5, PER_HOUR = 5, PER_DAY = 500, BETWEEN = 30_000;
const COOKIE = '__Host-atc3d';

const hex = (b: ArrayBuffer | Uint8Array): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const hash = async (s: string): Promise<string> => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));
function sixDigits(): string {
  for (;;) { const n = crypto.getRandomValues(new Uint32Array(1))[0]!; if (n < 4_294_000_000) return String(n % 1_000_000).padStart(6, '0'); } // every code as likely as any other
}
export function address(v: unknown): string {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (e.length > 254 || !/^[^\s@<>"',;:\\()[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e)) throw new Refused(400, 'That does not look like an email address.');
  return e;
}

export async function sendCode(env: Env, email: string, now: number): Promise<void> {
  const code = sixDigits(), day = Math.floor(now / DAY);
  await env.DB.batch([env.DB.prepare('DELETE FROM codes WHERE ends < ?').bind(now - HOUR), env.DB.prepare('DELETE FROM sessions WHERE ends < ?').bind(now), env.DB.prepare('DELETE FROM sent WHERE day < ?').bind(day)]);
  // asked and written in one go, so that of two requests at once only one sends a code
  const mine = await env.DB.prepare(`INSERT INTO codes (email, hash, ends, tries, sent, hour, count) VALUES (?1, ?2, ?3, 0, ?4, ?4, 1) ON CONFLICT (email) DO UPDATE SET hash = ?2, ends = ?3, tries = 0, sent = ?4,
    hour = CASE WHEN hour > ?5 THEN hour ELSE ?4 END, count = CASE WHEN hour > ?5 THEN count + 1 ELSE 1 END WHERE sent <= ?6 AND (hour <= ?5 OR count < ?7)`).bind(email, await hash(`${email}:${code}`), now + CODE_LASTS, now, now - HOUR, now - BETWEEN, PER_HOUR).run();
  if (!mine.meta.changes) {
    const was = await env.DB.prepare('SELECT sent FROM codes WHERE email = ?').bind(email).first<{ sent: number }>();
    throw new Refused(429, was && now - was.sent < BETWEEN ? 'A code was sent a moment ago. Look for it, or try again in half a minute.' : 'Too many codes for this address. Try again in an hour.');
  }
  const sent = await env.DB.prepare('INSERT INTO sent (day, count) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET count = count + 1 RETURNING count').bind(day).first<{ count: number }>();
  if (sent!.count > PER_DAY) throw new Refused(503, 'No more codes can be sent today. Your progress is still kept in this browser.');
  try {
    await env.EMAIL.send({ to: email, from: { email: 'signin@atc3d.app', name: 'ATC3D' }, subject: `${code} is your ATC3D code`,
      text: `Your code for ATC3D is ${code}\n\nIt works for 10 minutes. If you did not ask for it, ignore this email: nobody can sign in without the code.\n\nhttps://atc3d.app`,
      html: `<div style="font:16px/1.5 sans-serif;color:#162322"><p>Your code for ATC3D is</p><p style="font:600 32px/1.2 monospace;letter-spacing:4px;margin:16px 0">${code}</p><p>It works for 10 minutes. If you did not ask for it, ignore this email: nobody can sign in without the code.</p><p><a href="https://atc3d.app" style="color:#162322">atc3d.app</a></p></div>` });
  } catch (e) { console.error('The code could not be sent', e); throw new Refused(502, 'The email could not be sent. Check the address, or try again in a minute.'); }
}

/** The cookie of a new session, when the code is right. */
export async function signIn(env: Env, email: string, code: unknown, now: number): Promise<string> {
  const given = typeof code === 'string' ? code.replace(/\D/g, '') : '', wrong = new Refused(401, 'That code is not right, or it is too old.');
  // counted before it is looked at, so many tries at once count as many
  const row = await env.DB.prepare('UPDATE codes SET tries = tries + 1 WHERE email = ? AND tries < ? AND ends > ? RETURNING hash').bind(email, TRIES, now).first<{ hash: string }>();
  if (!row || given.length !== 6 || row.hash !== await hash(`${email}:${given}`)) throw wrong;
  const used = await env.DB.prepare('UPDATE codes SET ends = 0 WHERE email = ? AND hash = ? AND ends > ?').bind(email, row.hash, now).run(); // once only
  if (!used.meta.changes) throw wrong;
  const token = hex(random(32));
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (email, made) VALUES (?, ?) ON CONFLICT (email) DO NOTHING').bind(email, now),
    env.DB.prepare('INSERT INTO sessions (hash, user, ends) SELECT ?, id, ? FROM users WHERE email = ?').bind(await hash(token), now + SESSION_LASTS, email),
  ]);
  return cookie(token, SESSION_LASTS / 1000);
}
const cookie = (value: string, age: number): string => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
export const NO_COOKIE = cookie('', 0);
const tokenOf = (r: Request): string | undefined => new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(r.headers.get('Cookie') ?? '')?.[1];

export interface User { id: number; email: string }
export async function userOf(env: Env, r: Request, now: number): Promise<User> {
  const token = tokenOf(r), user = token ? await env.DB.prepare('SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user WHERE sessions.hash = ? AND sessions.ends > ?').bind(await hash(token), now).first<User>() : null;
  if (!user) throw new Refused(401, 'You are signed out.');
  return user;
}
export async function signOut(env: Env, r: Request): Promise<void> { const t = tokenOf(r); if (t) await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await hash(t)).run(); }
