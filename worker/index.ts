// Accounts: everything under /api. All other addresses are files, which Cloudflare hands out without coming here.
import { type Env, Refused, json } from './env.ts';
import { airport, dropShift, dropUser, progress, readShift, shifts, writeShift } from './progress.ts';
import { NO_COOKIE, address, sendCode, signIn, signOut, userOf } from './signin.ts';

async function body(r: Request): Promise<Record<string, unknown>> {
  const s = await r.text(); if (s.length > 20_000) throw new Refused(413, 'That is too much.');
  try { const v = JSON.parse(s) as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* told below */ }
  throw new Refused(400, 'That could not be read.');
}
async function answer(r: Request, env: Env, now: number): Promise<Response> {
  const url = new URL(r.url), what = `${r.method} ${url.pathname.slice('/api/'.length)}`;
  // only the game's own pages may change anything
  if (r.method !== 'GET' && r.headers.get('Origin') !== url.origin) throw new Refused(403, 'That did not come from the game.');
  if (what === 'POST code' || what === 'POST session') {
    if (!(await env.LIMIT.limit({ key: r.headers.get('CF-Connecting-IP') ?? 'none' })).success) throw new Refused(429, 'Too many tries. Wait a minute.');
    const b = await body(r), email = address(b.email);
    if (what === 'POST code') { await sendCode(env, email, now); return json({}); }
    return json({ email }, 200, { 'Set-Cookie': await signIn(env, email, b.code, now) });
  }
  if (what === 'DELETE session') { await signOut(env, r); return json({}, 200, { 'Set-Cookie': NO_COOKIE }); }
  const user = await userOf(env, r, now);
  if (what === 'POST progress') return json({ ...(await progress(env, user, await body(r))), email: user.email, shifts: await shifts(env, user) });
  if (what === 'DELETE account') { await dropUser(env, user); return json({}, 200, { 'Set-Cookie': NO_COOKIE }); }
  const [method, kind, at, more] = what.split(/[ /]/);
  if (kind !== 'shift' || !at || more !== undefined) throw new Refused(404, 'There is nothing here.');
  const place = airport(at);
  if (method === 'GET') return readShift(env, user, place);
  if (method === 'PUT') return json({ rev: await writeShift(env, user, place, r) });
  if (method === 'DELETE') { await dropShift(env, user, place, Number(url.searchParams.get('base'))); return json({}); }
  throw new Refused(405, 'That cannot be done here.');
}
export default {
  async fetch(r: Request, env: Env): Promise<Response> {
    if (!new URL(r.url).pathname.startsWith('/api/')) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    try { return await answer(r, env, Date.now()); } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status);
      console.error(e); return json({ error: 'Something went wrong. Your progress is still kept in this browser.' }, 500);
    }
  },
};
