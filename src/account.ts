// The player's account: best scores, movements and open shifts, the same in every browser. The browser's own copy stays
// the one that is played from, so the game goes on without an account or a connection. Settings belong to the computer.
import type { Code } from './sim/airport.ts';
import * as saved from './saved.ts';
import * as store from './store.ts';
import { pack, unpack } from './wire.ts';

const KEY = 'one-runway:account', PLACES: readonly Code[] = ['ksan', 'ksfo', 'katl'];
/** The shift as it was when browser and account last agreed: its number there (0 for none), and when it was saved (null for none). */
interface Agreed { rev: number; at: number | null }
interface Account { email: string; out: boolean; /** This browser's own count of movements goes under this name. */ device: string; /** Movements handled in other browsers. */ others: number; shifts: Partial<Record<Code, Agreed>> }
interface There { airport: Code; rev: number; at: number; clock: number; score: number }
/** Two shifts were played apart from each other; only the player can say which goes on. */
export interface Choice { airport: Code; here: { at: number; clock: number; score: number }; there: There }

const read = (): Account | null => { try { const a = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Account | null; return a && typeof a.email === 'string' && typeof a.device === 'string' ? a : null; } catch { return null; } };
const write = (a: Account): void => localStorage.setItem(KEY, JSON.stringify(a));
const agree = (c: Code, g: Agreed): void => { const a = read(); if (a) write({ ...a, shifts: { ...a.shifts, [c]: g } }); };

export const email = (): string | null => { const a = read(); return a && !a.out ? a.email : null; };
let choices: readonly Choice[] = [];
export const undecided = (): readonly Choice[] => choices;

/** `status` is 0 when there was no answer at all. */
export class Failed extends Error { readonly status: number; constructor(status: number, words: string) { super(words); this.status = status; } }
async function ask(method: string, path: string, body?: unknown): Promise<Response> {
  let r: Response;
  try { r = await fetch(`/api/${path}`, { method, body: body === undefined ? null : body instanceof Blob ? body : JSON.stringify(body), signal: AbortSignal.timeout(30_000) }); } catch { throw new Failed(0, 'The account could not be reached. Check your connection and try again.'); }
  if (r.ok) return r;
  const words = await r.json().then((j: { error?: unknown }) => j.error, () => null); throw new Failed(r.status, typeof words === 'string' ? words : 'The account could not be reached. Try again in a minute.');
}

const send = async (c: Code, base: number): Promise<void> => {
  const k = await saved.take(c); if (!k) return;
  const { at, clock, score } = k.about, r = await ask('PUT', `shift/${c}?${new URLSearchParams({ base: String(base), at: String(at), clock: String(clock), score: String(score) })}`, await pack(k));
  agree(c, { rev: ((await r.json()) as { rev: number }).rev, at });
};
/** Takes the account's shift, if it is still the one looked at, and nothing was saved here since (`seen`). */
const fetchShift = async (c: Code, rev: number, seen: number | null, playing: Playing = () => null): Promise<void> => {
  const r = await ask('GET', `shift/${c}`), now = Number(r.headers.get('X-Rev')), k = (await unpack(await r.blob())) as saved.Kept;
  if (now !== rev) throw new Failed(409, 'The shift in your account has just changed. Look again before you choose.');
  if (playing() === c || (saved.about(c)?.at ?? null) !== seen) return;
  await saved.put(c, k); agree(c, { rev, at: k.about.at });
};
/** The airport whose open shift is under way, asked again at the last moment. */
type Playing = () => Code | null;
/** One airport's shift, brought to the same on both sides. While it is being played nothing may take its place here. */
async function settle(c: Code, there: There | undefined, playing: Playing): Promise<Choice | null> {
  const was = read()?.shifts[c] ?? { rev: 0, at: null }, about = saved.about(c), here = about && await saved.take(c) ? about : null, rev = there?.rev ?? 0;
  if (about && !here) { if (there && playing() !== c) await fetchShift(c, rev, about.at, playing); return null; } // the browser lost the shift itself: that is no wish to delete it
  const changed = (here?.at ?? null) !== was.at, moved = rev !== was.rev;
  if (there && here && there.at === here.at) { agree(c, { rev, at: here.at }); return null; }
  if (changed && here && (!moved || !there)) { await send(c, rev); return null; }
  if (changed && !here && !moved) { if (there) await ask('DELETE', `shift/${c}?base=${rev}`); agree(c, { rev: 0, at: null }); return null; }
  if (!moved || playing() === c) return null;
  if (changed && here && there) return { airport: c, here: { at: here.at, clock: here.clock, score: here.score }, there };
  if (there) await fetchShift(c, rev, here?.at ?? null, playing); else { await saved.forget(c); agree(c, { rev: 0, at: null }); }
  return null;
}
async function once(playing: Playing): Promise<void> {
  const a = read(); if (!a || a.out) return;
  try {
    const own = Math.max(0, store.moves() - a.others), r = (await (await ask('POST', 'progress', { device: a.device, moves: own, best: store.bests() })).json()) as { moves: number; best: Record<string, number>; shifts: There[] };
    const others = Math.max(0, r.moves - own), since = store.moves() - a.others - own; // a plane may have landed meanwhile
    write({ ...read()!, others }); store.gained(own + since + others, r.best);
    const found: Choice[] = []; let failed: unknown = null;
    for (const c of PLACES) try { const x = await settle(c, r.shifts.find((s) => s.airport === c), playing); if (x) found.push(x); } catch (e) { if (e instanceof Failed && e.status === 401) throw e; failed = e; } // one that fails does not hold up the others
    choices = found; if (failed) throw failed;
  } catch (e) { if (e instanceof Failed && e.status === 401) { const now = read(); if (now) write({ ...now, out: true }); choices = []; } throw e; }
}
let line: Promise<unknown> = Promise.resolve();
const queue = (what: () => Promise<void>): Promise<void> => { const next = line.then(() => (navigator.locks ? navigator.locks.request(KEY, what) : what())); line = next.catch(() => undefined); return next; };
/** Brings browser and account together, one time after another. */
export const sync = (playing: Playing = () => null): Promise<void> => queue(() => once(playing));

export const askCode = async (to: string): Promise<void> => { await ask('POST', 'code', { email: to }); };
/** Whose progress this browser still holds after a session ran out, when that is somebody else's. */
export const former = (to: string): string | null => { const a = read(); return a && a.email !== to.trim().toLowerCase() ? a.email : null; };
/** What this browser has goes into the account with the first sync, unless it belongs to another account: then it is put away first. */
export async function signIn(to: string, code: string): Promise<void> {
  const me = ((await (await ask('POST', 'session', { email: to, code })).json()) as { email: string }).email, was = read();
  if (was && was.email !== me) { store.cleared(); for (const c of PLACES) await saved.forget(c); }
  write(was?.email === me ? { ...was, out: false } : { email: me, out: false, device: crypto.randomUUID(), others: 0, shifts: {} });
  await sync();
}
export const decide = (x: Choice, keep: 'here' | 'there'): Promise<void> => queue(async () => {
  if (keep === 'here') await send(x.airport, x.there.rev); else {
    try { await fetchShift(x.airport, x.there.rev, x.here.at); } catch (e) { if (e instanceof Failed && e.status === 409) await once(() => null); throw e; }
  }
  choices = choices.filter((c) => c.airport !== x.airport);
});
/** Everything is in the account by then, so it goes from this browser. */
export async function signOut(): Promise<void> {
  await sync(); if (choices.length) throw new Failed(0, 'First choose which shift to keep.');
  await ask('DELETE', 'session'); localStorage.removeItem(KEY); store.cleared(); for (const c of PLACES) await saved.forget(c);
}
/** The account goes, and this browser keeps what it has. */
export async function erase(): Promise<void> { await ask('DELETE', 'account'); localStorage.removeItem(KEY); choices = []; }
