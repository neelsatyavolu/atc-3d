// The account from both ends: the real server on a real database, and browsers that come and go.
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import server from '../worker/index.ts';
import type { Env, Statement } from '../worker/env.ts';
import { Autopilot } from '../src/sim/autopilot.ts';
import { OPEN, openShift } from '../src/sim/scenario.ts';
import { type Snapshot, restore, snapshot } from '../src/sim/snapshot.ts';
import { World } from '../src/sim/world.ts';
import { pack, unpack } from '../src/wire.ts';
import type { Kept } from '../src/saved.ts';

function database(): Env['DB'] {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON'); db.exec(readFileSync('worker/migrations/0001_accounts.sql', 'utf8'));
  const make = (sql: string, v: unknown[] = []): Statement => {
    // numbered places can come more than once; D1 fills them the same way
    const numbered = /\?\d/.test(sql), args = (numbered ? [Object.fromEntries(v.map((x, i) => [String(i + 1), x]))] : v) as never[], run = () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
    return { bind: (...b) => make(sql, b), first: async <T>() => (db.prepare(sql).get(...args) as T | undefined) ?? null, all: async <T>() => ({ results: db.prepare(sql).all(...args) as T[] }), run: async () => run(), now: run } as Statement;
  };
  return { prepare: (sql) => make(sql), batch: async (all) => { db.exec('BEGIN'); try { const r = all.map((s) => (s as unknown as { now(): { meta: { changes: number } } }).now()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}
let env: Env, mails: { to: string; text: string }[], open = true;
const HOME = 'https://atc3d.app', codeIn = (m: { text: string } | undefined) => /\b(\d{6})\b/.exec(m!.text)![1]!;

/** A browser with its own memory; the page in it can be opened again and again. */
class Browser {
  local = new Map<string, string>(); kept = new Map<string, Kept>(); cookie = ''; online = true; /** The words about a shift are there, and the shift is not. */ lost = false;
  use(): void {
    vi.stubGlobal('localStorage', { getItem: (k: string) => this.local.get(k) ?? null, setItem: (k: string, v: string) => void this.local.set(k, v), removeItem: (k: string) => void this.local.delete(k) });
    vi.stubGlobal('fetch', async (path: string, o: RequestInit) => {
      if (!this.online) throw new TypeError('offline');
      const r = await server.fetch(new Request(HOME + path, { ...o, headers: { Origin: HOME, Cookie: this.cookie } }), env), c = r.headers.get('Set-Cookie'); if (c) this.cookie = c.split(';')[0]!; return r;
    });
    vi.doMock('../src/saved.ts', () => ({ about: (c: string) => this.kept.get(c)?.about ?? null, take: async (c: string) => (this.lost ? null : this.kept.get(c) ?? null), put: async (c: string, k: Kept) => void this.kept.set(c, k), forget: async (c: string) => void this.kept.delete(c) }));
  }
  async page() { this.use(); vi.resetModules(); return { account: await import('../src/account.ts'), store: await import('../src/store.ts') }; }
  play(c: string, at: number, score = at): void { this.kept.set(c, { about: { at, clock: 30000, score, stats: {}, scenario: {} } as unknown as Kept['about'], s: { nodes: [undefined, at] } as unknown as Snapshot }); }
}
async function signedIn(b: Browser, email = 'pat@example.com') {
  const p = await b.page(); vi.setSystemTime(Date.now() + 60_000); await p.account.askCode(email); await p.account.signIn(email, codeIn(mails.at(-1))); return p;
}
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: 1.8e12 }); mails = []; open = true; env = { DB: database(), EMAIL: { send: async (m) => void mails.push(m) }, LIMIT: { limit: async () => ({ success: open }) } }; });

describe('signing in', () => {
  it('takes the code that was sent, once, and no other', async () => {
    const b = new Browser(), { account } = await b.page(); await account.askCode(' Pat@Example.com '); expect(mails[0]!.to).toBe('pat@example.com');
    const code = codeIn(mails[0]), wrong = code === '000000' ? '000001' : '000000';
    await expect(account.signIn('pat@example.com', wrong)).rejects.toThrow('not right'); expect(account.email()).toBeNull();
    await account.signIn('pat@example.com', code); expect(account.email()).toBe('pat@example.com');
    const other = await new Browser().page(); await expect(other.account.signIn('pat@example.com', code)).rejects.toThrow('not right');
  });
  it('gives up after five wrong codes, and after ten minutes', async () => {
    const { account } = await new Browser().page(); await account.askCode('pat@example.com'); const code = codeIn(mails[0]), wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await expect(account.signIn('pat@example.com', wrong)).rejects.toThrow(); await expect(account.signIn('pat@example.com', code)).rejects.toThrow('not right');
    vi.setSystemTime(Date.now() + 60_000); await account.askCode('pat@example.com'); vi.setSystemTime(Date.now() + 601_000); await expect(account.signIn('pat@example.com', codeIn(mails[1]))).rejects.toThrow('not right');
  });
  it('sends no more than five codes an hour, none in a hurry, and none to what is not an address', async () => {
    const { account } = await new Browser().page(); await account.askCode('pat@example.com'); await expect(account.askCode('pat@example.com')).rejects.toThrow('a moment ago');
    for (let i = 0; i < 4; i++) { vi.setSystemTime(Date.now() + 60_000); await account.askCode('pat@example.com'); } vi.setSystemTime(Date.now() + 60_000); await expect(account.askCode('pat@example.com')).rejects.toThrow('Too many');
    const both = await Promise.allSettled([account.askCode('kim@example.com'), account.askCode('kim@example.com')]); expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1); mails.pop();
    for (const bad of ['pat', 'a@b', 'a b@c.de', 'a@b.de, c@d.ef', 'a@b.de\nBcc: c@d.ef', '']) await expect(account.askCode(bad)).rejects.toThrow('email address'); expect(mails).toHaveLength(5);
    open = false; await expect(account.askCode('sam@example.com')).rejects.toThrow('Wait a minute');
  });
  it('listens only to the game itself, and to nobody without a session', async () => {
    const ask = (path: string, o: RequestInit = {}) => server.fetch(new Request(`${HOME}/api/${path}`, o), env);
    expect((await ask('code', { method: 'POST', body: '{"email":"pat@example.com"}', headers: { Origin: 'https://elsewhere.example' } })).status).toBe(403); expect((await ask('code', { method: 'POST', body: '{}' })).status).toBe(403);
    for (const [m, p] of [['GET', 'shift/ksfo'], ['PUT', 'shift/ksfo'], ['POST', 'progress'], ['DELETE', 'account'], ['GET', 'anything']]) expect((await ask(p!, { method: m!, headers: { Origin: HOME } })).status).toBe(401);
  });
});

describe('progress', () => {
  it('kept in the browser before there was an account goes into it, and comes out elsewhere', async () => {
    const a = new Browser(); a.play('ksfo', 100, 4920); a.play('katl', 50); const before = await a.page(); for (let i = 0; i < 7; i++) before.store.moved(); before.store.record('first-light', 900);
    const here = await signedIn(a); expect(here.store.moves()).toBe(7); expect(a.kept.size).toBe(2); expect(here.account.undecided()).toEqual([]);
    const b = new Browser(), there = await signedIn(b); expect(there.store.moves()).toBe(7); expect(Object.values(there.store.bests())).toEqual([900]);
    expect(b.kept.get('ksfo')).toEqual(a.kept.get('ksfo')); expect(b.kept.get('katl')).toEqual(a.kept.get('katl'));
  });
  it('adds up movements from every browser, however often they are told', async () => {
    const a = new Browser(), b = new Browser(); let p = await signedIn(a); p.store.moved(); p.store.moved(); await p.account.sync(); await p.account.sync();
    p = await signedIn(b); expect(p.store.moves()).toBe(2); p.store.moved(); await p.account.sync(); p = await a.page(); expect(p.store.moves()).toBe(2); await p.account.sync(); await p.account.sync(); expect(p.store.moves()).toBe(3);
  });
  it('follows a shift from browser to browser, and its end', async () => {
    const a = new Browser(), b = new Browser(); a.play('ksfo', 100); await signedIn(a); let p = await signedIn(b); b.play('ksfo', 200); await p.account.sync();
    p = await a.page(); await p.account.sync(); expect(a.kept.get('ksfo')!.about.at).toBe(200); a.kept.delete('ksfo'); await p.account.sync();
    p = await b.page(); await p.account.sync(); expect(b.kept.size).toBe(0);
  });
  it('asks when two shifts were played apart, and loses neither until then', async () => {
    for (const keep of ['here', 'there'] as const) {
      const a = new Browser(), b = new Browser(), who = `${keep}@example.com`; a.play('ksfo', 100); await signedIn(a, who); b.play('ksfo', 300);
      let p = await signedIn(b, who); expect(p.account.undecided()).toHaveLength(1); expect(b.kept.get('ksfo')!.about.at).toBe(300); await p.account.sync(); expect(p.account.undecided()).toHaveLength(1);
      await expect(p.account.signOut()).rejects.toThrow('choose'); await p.account.decide(p.account.undecided()[0]!, keep); expect(p.account.undecided()).toEqual([]); expect(b.kept.get('ksfo')!.about.at).toBe(keep === 'here' ? 300 : 100);
      p = await a.page(); await p.account.sync(); expect(a.kept.get('ksfo')!.about.at).toBe(keep === 'here' ? 300 : 100);
    }
  });
  it('never puts another shift in the place of the one being played', async () => {
    const a = new Browser(), b = new Browser(); a.play('ksfo', 100); await signedIn(a); let p = await signedIn(b); b.play('ksfo', 200); await p.account.sync();
    p = await a.page(); await p.account.sync(() => 'ksfo'); expect(a.kept.get('ksfo')!.about.at).toBe(100); a.play('ksfo', 300); await p.account.sync(() => 'ksfo'); expect(a.kept.get('ksfo')!.about.at).toBe(300);
    await p.account.sync(); expect(p.account.undecided()).toHaveLength(1); // asked once the title is up
    p = await b.page(); await p.account.sync(); expect(b.kept.get('ksfo')!.about.at).toBe(200);
  });
  it('plays on without a connection, and catches up later', async () => {
    const a = new Browser(), p = await signedIn(a); a.online = false; a.play('ksan', 400); p.store.moved(); await expect(p.account.sync()).rejects.toThrow('could not be reached'); expect(p.account.email()).toBe('pat@example.com'); expect(a.kept.size).toBe(1);
    await expect(p.account.signOut()).rejects.toThrow(); expect(a.kept.size).toBe(1); a.online = true; await p.account.sync(); const b = new Browser(); await signedIn(b); expect(b.kept.size).toBe(1);
  });
  it('leaves the browser on signing out, and the account on deleting it', async () => {
    const a = new Browser(); a.play('ksfo', 100); let p = await signedIn(a); p.store.moved(); await p.account.signOut(); expect([a.kept.size, p.store.moves(), p.account.email()]).toEqual([0, 0, null]);
    p = await signedIn(a); expect([a.kept.size, p.store.moves()]).toEqual([1, 1]); await p.account.erase(); expect([a.kept.size, p.store.moves(), p.account.email()]).toEqual([1, 1, null]);
    const b = new Browser(), q = await signedIn(b); expect([b.kept.size, q.store.moves()]).toEqual([0, 0]);
  });
  it('takes a shift the browser lost for lost, not for deleted', async () => {
    const a = new Browser(); a.play('ksfo', 100); const p = await signedIn(a), k = a.kept.get('ksfo')!; a.lost = true; await p.account.sync(); expect(a.kept.get('ksfo')).toEqual(k); a.lost = false; await p.account.sync();
    const b = new Browser(); await signedIn(b); expect(b.kept.size).toBe(1);
  });
  it('of one account does not go into another once a session has run out', async () => {
    const a = new Browser(); a.play('ksfo', 100); let p = await signedIn(a); p.store.moved(); await p.account.sync(); a.cookie = ''; await expect(p.account.sync()).rejects.toThrow('signed out'); expect(p.account.email()).toBeNull(); expect(a.kept.size).toBe(1);
    expect(p.account.former('sam@example.com')).toBe('pat@example.com'); expect(p.account.former('Pat@example.com')).toBeNull(); p = await signedIn(a, 'sam@example.com'); expect([a.kept.size, p.store.moves()]).toEqual([0, 0]);
    const b = new Browser(), q = await signedIn(b); expect([b.kept.size, q.store.moves()]).toEqual([1, 1]);
  });
  it('is not chosen unseen: a shift that changed meanwhile is shown again', async () => {
    const a = new Browser(), b = new Browser(); a.play('ksfo', 100); let p = await signedIn(a); b.play('ksfo', 300); const q = await signedIn(b), old = q.account.undecided()[0]!;
    p = await a.page(); a.play('ksfo', 200); await p.account.sync(); b.use(); await expect(q.account.decide(old, 'there')).rejects.toThrow('just changed'); expect(b.kept.get('ksfo')!.about.at).toBe(300); expect(q.account.undecided()[0]!.there.at).toBe(200);
    await expect(q.account.decide(old, 'here')).rejects.toThrow('saved a shift since');
  });
  it('is nobody else\'s', async () => {
    const a = new Browser(), b = new Browser(); a.play('ksfo', 100); await signedIn(a); const p = await signedIn(b, 'sam@example.com'); expect(b.kept.size).toBe(0); b.play('ksfo', 500); await p.account.sync();
    const q = await a.page(); await q.account.sync(); expect(a.kept.get('ksfo')!.about.at).toBe(100);
  });
});

describe('a shift on its way', () => {
  it('goes on exactly as if it had stayed', async () => {
    const w = new World({ ...openShift(OPEN), start: 8 * 3600 }, 5), pilot = new Autopilot(w); for (let i = 0; i < 20 * 900; i++) { w.step(); pilot.step(); }
    const s = snapshot(w), parcel = await pack(s), [a, b] = [restore(structuredClone(s))!, restore((await unpack(parcel)) as Snapshot)!]; for (let i = 0; i < 20 * 300; i++) { a.step(); b.step(); }
    expect(JSON.stringify(snapshot(b))).toBe(JSON.stringify(snapshot(a))); expect(b.planes.length).toBeGreaterThan(3);
  }, 30000);
  it('may be larger than one row of the database', async () => {
    const bytes = new Uint8Array(2_600_000).map((_, i) => (i * 7919) >> 3); bytes.set([0x1f, 0x8b]); const b = new Browser(); await signedIn(b);
    const ask = (m: string, q: string, body?: BodyInit) => server.fetch(new Request(`${HOME}/api/shift/katl${q}`, { method: m, body: body ?? null, headers: { Origin: HOME, Cookie: b.cookie } }), env);
    expect((await ask('PUT', '?base=0&at=1&clock=2&score=3', bytes)).status).toBe(200); expect(new Uint8Array(await (await ask('GET', '')).arrayBuffer())).toEqual(bytes);
    expect((await ask('PUT', '?base=0&at=1&clock=2&score=3', bytes)).status).toBe(409); expect((await ask('PUT', '?base=1&at=1&clock=2&score=x', bytes)).status).toBe(400); expect((await ask('GET', '')).status).toBe(200);
  });
});
