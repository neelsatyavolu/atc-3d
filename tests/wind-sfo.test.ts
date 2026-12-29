// San Francisco in the wind: when the 1s close, everybody lands on and leaves from the 28s.
import { beforeAll, describe, expect, it } from 'vitest';

process.env.AIRPORT = 'ksfo';
const load = async () => ({
  ...(await import('../src/sim/wind.ts')), ...(await import('../src/sim/weather.ts')), ...(await import('../src/sim/world.ts')), ...(await import('../src/sim/autopilot.ts')), ...(await import('../src/sim/scenario.ts')), ...(await import('../src/sim/network.ts')),
  ...(await import('../src/commands/commands.ts')), words: await import('../src/audio/phrases.ts'),
});
let m: Awaited<ReturnType<typeof load>>;
beforeAll(async () => { m = await load(); }, 30000);
const H = 3600, sky = (from: number, wind: number, more = {}) => ({ cloud: 0.2, fog: 0, rain: 0, from, wind, gust: 0.3, ...more });
const seedFor = (id: string): number => { for (let s = 1; s < 60; s++) if (m.dayOf(s, 8 * H).id === id) return s; throw new Error(id); };
/** The first time of day from `t` on at which the airport works in one of these ways. */
const when = (seed: number, t: number, ...flows: string[]): number => { while (!flows.includes(m.flowAt(seed, t))) t += 60; return t; };
const closed = ['28s', '28s low'];

describe('the runways the wind leaves open', () => {
  it('reads the wind along and across a runway', () => {
    expect(m.bearing('28R')).toBeCloseTo(284.8, 0); expect(m.against(sky(285, 20), '28R')).toBeCloseTo(20, 0); expect(m.against(sky(105, 20), '28R')).toBeCloseTo(-20, 0);
    expect(m.across(sky(285, 20, { gust: 0 }), '01L')).toBeCloseTo(20, 0);
  });
  it('closes the 1s to a strong west wind and to one from behind, sooner in the rain', () => {
    expect(m.flowFor(sky(285, 14), 'west')).toBe('west'); expect(m.flowFor(sky(285, 24), 'west')).toBe('28s');
    expect(m.flowFor(sky(220, 11), 'west')).toBe('28s'); expect(m.flowFor(sky(285, 17), 'west')).toBe('west'); expect(m.flowFor(sky(285, 17, { rain: 0.5 }), 'west')).toBe('28s');
    expect(m.flowFor(sky(285, 24, { cloud: 0.95 }), 'west')).toBe('28s low');
  });
  it('opens them again only when it has clearly eased', () => { expect(m.flowFor(sky(285, 18), 'west')).toBe('west'); expect(m.flowFor(sky(285, 18), '28s')).toBe('28s'); expect(m.flowFor(sky(285, 13), '28s')).toBe('west'); });
  it('closes them on some days and not on others, and never for a moment only', () => {
    const days = Array.from({ length: 60 }, (_, seed) => { let n = 0, was = 'west', since = 0; for (let t = 0; t < 24 * H; t += 300) { const f = m.flowAt(seed, t); if (f !== was) { if (since) expect(t - since, `${seed}`).toBeGreaterThanOrEqual(2400); was = f; since = t; } if (closed.includes(f)) n++; } return n; });
    const some = days.filter((n) => n > 0).length; expect(some).toBeGreaterThan(20); expect(some).toBeLessThan(50);
  });
});

describe('a gale', () => {
  it('moves takeoffs and landings to the 28s, sends those on their way there, and nobody new to the 1s', () => {
    const seed = seedFor('gale'), at = when(seed, 6 * H, ...closed), w = new m.World({ ...m.openShift(m.OPEN), start: at - 720, lives: Infinity }, seed), a = new m.Autopilot(w), late = new Set<string>(), gone: { line: string; id: string }[] = [];
    let diverted = 0, seen = 0;
    while (w.time < 720 + 45 * 60) {
      const on = new Map(w.planes.filter((p) => p.phase === 'taxiOut').map((p) => [p.id, p.rwy])), was = w.flowName;
      w.step(); a.step(); expect(w.over).not.toBe('crash');
      if (was === 'west' && w.flowName === '28s') for (const p of w.planes) if (!p.arrival && p.rwy.startsWith('01') && ['taxiOut', 'holding', 'entering', 'lined', 'roll'].includes(p.phase)) late.add(p.id);
      if (w.flowName === '28s') for (const p of w.planes) if (on.get(p.id)?.startsWith('01') && p.rwy.startsWith('28')) diverted++;
      for (; seen < w.uses.length; seen++) { const u = w.uses[seen]!; if (w.flowName === '28s' && u.kind === 'depart') gone.push({ line: u.line, id: u.plane }); }
    }
    const said = w.events.filter((e) => e.kind === 'sky').map((e) => e.text).join('; ');
    expect(said).toMatch(/getting too strong for runways 01L and 01R/); expect(said).toMatch(/runways 01L and 01R are closed\. Takeoffs move to 28L and 28R/);
    for (const g of gone) if (g.line.startsWith('01')) expect(late.has(g.id), g.id).toBe(true);
    expect(diverted).toBeGreaterThan(0); expect(new Set(gone.map((g) => g.line).filter((l) => l.startsWith('10'))).size).toBe(2); expect(w.stats.landed).toBeGreaterThan(12);
    expect(w.shut.map(m.usualEnd)).toEqual(['01L', '01R']);
    const { bank, pieces } = m.words; for (const l of w.radio) { const p = pieces(l.text, l.from, l.plane); expect(p, l.text).not.toBeNull(); for (const q of p!) if (!q.flight) expect(bank(l.from).has(q.key), `${l.text}: ${q.key}`).toBe(true); }
  }, 60000);
  it('leaves a plane that was told to hold where it is', () => {
    const seed = seedFor('gale'), w = new m.World({ ...m.openShift(m.OPEN), start: when(seed, 6 * H, ...closed) - 600, lives: Infinity }, seed), a = new m.Autopilot(w); while (w.time < 590) { w.step(); a.step(); }
    const held = w.planes.filter((p) => p.phase === 'taxiOut' && p.rwy.startsWith('01')); expect(held.length).toBeGreaterThan(0); for (const p of held) p.holdPosition = true;
    while (w.time < 700) w.step(); expect(w.flowName).toBe('28s'); for (const p of held) if (p.phase === 'taxiOut') expect(p.holdPosition, p.id).toBe(true);
  }, 30000);
  it('moves takeoffs from 28R to 28L when low cloud leaves 28R to the landings', () => {
    const seed = seedFor('storm'), w = new m.World({ ...m.openShift(m.OPEN), start: when(seed, 6 * H, '28s low') - 900, lives: Infinity }, seed), a = new m.Autopilot(w); let was = 0, moved = 0;
    while (w.time < 1500) { const to = new Set(w.planes.filter((p) => p.phase === 'taxiOut' && p.rwy === '28R').map((p) => p.id)); was = Math.max(was, to.size); w.step(); a.step(); if (w.flowName === '28s low') moved += w.planes.filter((p) => to.has(p.id) && p.rwy === '28L').length; }
    expect(was).toBeGreaterThan(0); expect(moved).toBeGreaterThan(0); expect(w.over).not.toBe('crash');
  }, 60000);
  it('lets planes over the closed runways without asking', () => {
    const seed = seedFor('gale'), w = new m.World({ ...m.openShift(m.OPEN), start: when(seed, 6 * H, ...closed) + H, lives: Infinity }, seed), a = new m.Autopilot(w); let over = 0;
    while (w.time < 25 * 60) { w.step(); a.step(); for (const p of w.planes) if (p.phase === 'crossing' && w.crossingLine(p)!.id.startsWith('01')) over++; }
    expect(over).toBeGreaterThan(0); expect(w.radio.some((l) => /cross runway 0?1/.test(l.text))).toBe(false);
  }, 60000);
  it('gives the 1s back when it has blown over', () => {
    const seed = seedFor('gale'), shut = when(seed, 6 * H, ...closed), open = when(seed, shut, 'west'), w = new m.World({ ...m.openShift(m.OPEN), start: open - 300, lives: Infinity }, seed), a = new m.Autopilot(w), lines = new Set<string>();
    expect(w.flowName).toBe('28s'); while (w.time < 30 * 60) { w.step(); a.step(); for (const p of w.planes) if (p.phase === 'roll') lines.add(p.rwy); }
    expect(w.flowName).toBe('west'); expect(w.over).not.toBe('crash'); expect([...lines].some((l) => l.startsWith('01'))).toBe(true);
  }, 60000);
});

it('sends nobody over 28L before there is room at 28R', () => {
  const seed = seedFor('gale'), w = new m.World({ ...m.openShift(m.OPEN), start: when(seed, 6 * H, ...closed) + H, lives: Infinity }, seed), a = new m.Autopilot(w); let held = 0;
  while (w.time < 50 * 60) {
    w.step(); a.step();
    for (const p of w.planes) if (p.crossTo === 'F.n' && p.v < 0.1 && w.time - p.since > 45) held++;
  }
  expect(held).toBe(0);
}, 60000);

it('goes on with a shift saved before 28R had its own way on', async () => {
  const { earlierMark, mapMark, restore, snapshot } = await import('../src/sim/snapshot.ts'), w = new m.World({ ...m.openShift(m.OPEN), start: 9 * H }, 4), a = new m.Autopilot(w); while (w.time < 300) { w.step(); a.step(); }
  expect(earlierMark()).toBe('2:868621551'); expect(mapMark()).not.toBe(earlierMark()); // the map as it was then, number for number
  expect(restore({ ...structuredClone(snapshot(w)), map: earlierMark() })!.planes.length).toBe(w.planes.length);
}, 30000);
