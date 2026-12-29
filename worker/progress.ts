// What an account keeps: movements handled, best scores, and one open shift for each airport.
import { type Env, Refused } from './env.ts';
import type { User } from './signin.ts';

const AIRPORTS: readonly string[] = ['ksan', 'ksfo', 'katl'], MOST = 1e8, SLOTS = 100, DEVICES = 5000;
const PART = 1_000_000, BIGGEST = 12_000_000;
export interface Shift { airport: string; rev: number; at: number; clock: number; score: number }

const count = (v: unknown): number => { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MOST) throw new Refused(400, 'That is not a score.'); return Math.round(v); };
/** Takes in what one browser knows, and answers with what all of them together make. */
export async function progress(env: Env, user: User, body: Record<string, unknown>): Promise<{ moves: number; best: Record<string, number> }> {
  const { device, moves, best } = body;
  if (typeof device !== 'string' || !/^[0-9a-f-]{36}$/.test(device) || !best || typeof best !== 'object') throw new Refused(400, 'That is not progress.');
  const scores = Object.entries(best), db = env.DB;
  if (scores.length > SLOTS || scores.some(([k]) => !/^[a-z0-9:-]{1,40}$/.test(k))) throw new Refused(400, 'Those are not scores.');
  const [told] = await db.batch([
    db.prepare('INSERT INTO moves (user, device, count) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM moves WHERE user = ?1 AND device <> ?2) < ?4 ON CONFLICT (user, device) DO UPDATE SET count = max(count, excluded.count)').bind(user.id, device, count(moves), DEVICES),
    ...scores.map(([k, v]) => db.prepare('INSERT INTO best (user, slot, score) SELECT ?1, ?2, ?3 WHERE (SELECT count(*) FROM best WHERE user = ?1 AND slot <> ?2) < ?4 ON CONFLICT (user, slot) DO UPDATE SET score = max(score, excluded.score)').bind(user.id, k, count(v), SLOTS)),
  ]);
  if (!told!.meta.changes) throw new Refused(409, 'This account is in use in too many browsers.'); // said aloud, or signing out would lose the count
  const all = await db.prepare('SELECT coalesce(sum(count), 0) AS n FROM moves WHERE user = ?').bind(user.id).first<{ n: number }>(), tops = await db.prepare('SELECT slot, score FROM best WHERE user = ?').bind(user.id).all<{ slot: string; score: number }>();
  return { moves: all!.n, best: Object.fromEntries(tops.results.map((r) => [r.slot, r.score])) };
}

export const shifts = async (env: Env, user: User): Promise<Shift[]> => (await env.DB.prepare('SELECT airport, rev, at, clock, score FROM shifts WHERE user = ?').bind(user.id).all<Shift>()).results;
export const airport = (v: string): string => { if (!AIRPORTS.includes(v)) throw new Refused(404, 'There is no such airport.'); return v; };
const MOVED_ON = 'Another browser has saved a shift since.';

export async function readShift(env: Env, user: User, at: string): Promise<Response> {
  const s = await env.DB.prepare('SELECT rev FROM shifts WHERE user = ? AND airport = ?').bind(user.id, at).first<{ rev: number }>(); if (!s) throw new Refused(404, 'There is no shift.');
  const { results } = await env.DB.prepare('SELECT data FROM parts WHERE user = ? AND airport = ? AND rev = ? ORDER BY n').bind(user.id, at, s.rev).all<{ data: ArrayBuffer | number[] }>();
  if (!results.length) throw new Refused(409, MOVED_ON); // replaced between the two questions
  return new Response(new Blob(results.map((r) => new Uint8Array(r.data))), { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Rev': String(s.rev), 'X-Content-Type-Options': 'nosniff' } });
}
/** Takes the place of the shift the browser last saw (`base`, 0 for none), and of no other. */
export async function writeShift(env: Env, user: User, at: string, r: Request): Promise<number> {
  const q = new URL(r.url).searchParams, [base, saved, clock, score] = ['base', 'at', 'clock', 'score'].map((k) => (q.has(k) ? Number(q.get(k)) : NaN)) as [number, number, number, number];
  if (![base, saved, clock, score].every(Number.isFinite)) throw new Refused(400, 'That is not a shift.');
  const big = new Refused(413, 'That shift is too big to keep.'); if (Number(r.headers.get('Content-Length')) > BIGGEST) throw big;
  const data = new Uint8Array(await r.arrayBuffer()); if (data.length > BIGGEST) throw big; if (data[0] !== 0x1f || data[1] !== 0x8b) throw new Refused(400, 'That is not a shift.');
  // any number no other write has: two at the same moment must not take each other's parts for their own
  const [hi, lo] = crypto.getRandomValues(new Uint32Array(2)) as unknown as [number, number], rev = (hi % 2 ** 20) * 2 ** 32 + lo + 1;
  const db = env.DB, mine = 'EXISTS (SELECT 1 FROM shifts WHERE user = ?1 AND airport = ?2 AND rev = ?3)';
  const first = base === 0 ? db.prepare('INSERT INTO shifts (user, airport, rev, at, clock, score) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(user.id, at, rev, saved, clock, score)
    : db.prepare('UPDATE shifts SET rev = ?, at = ?, clock = ?, score = ? WHERE user = ? AND airport = ? AND rev = ?').bind(rev, saved, clock, score, user.id, at, base);
  const pieces = Array.from({ length: Math.ceil(data.length / PART) }, (_, n) => db.prepare(`INSERT INTO parts (user, airport, rev, n, data) SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${mine} ON CONFLICT DO NOTHING`).bind(user.id, at, rev, n, data.slice(n * PART, (n + 1) * PART)));
  const [done] = await db.batch([first, ...pieces, db.prepare(`DELETE FROM parts WHERE user = ?1 AND airport = ?2 AND rev <> ?3 AND ${mine}`).bind(user.id, at, rev)]);
  if (!done!.meta.changes) throw new Refused(409, MOVED_ON);
  return rev;
}
export async function dropShift(env: Env, user: User, at: string, base: number): Promise<void> {
  const [, done] = await env.DB.batch([env.DB.prepare('DELETE FROM parts WHERE user = ? AND airport = ? AND rev = ?').bind(user.id, at, base), env.DB.prepare('DELETE FROM shifts WHERE user = ? AND airport = ? AND rev = ?').bind(user.id, at, base)]);
  if (!done!.meta.changes && await env.DB.prepare('SELECT 1 AS x FROM shifts WHERE user = ? AND airport = ?').bind(user.id, at).first()) throw new Refused(409, MOVED_ON);
}
/** The account and all it kept. */
export async function dropUser(env: Env, user: User): Promise<void> {
  await env.DB.batch([...['parts', 'shifts', 'best', 'moves', 'sessions'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user = ?`).bind(user.id)), env.DB.prepare('DELETE FROM codes WHERE email = ?').bind(user.email), env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id)]);
}
