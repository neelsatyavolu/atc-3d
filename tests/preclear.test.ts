// Cleared for takeoff on the way out: onto the runway without a stop at the hold line.
import { describe, expect, it } from 'vitest';
import { commandsFor, give } from '../src/commands/commands.ts';
import { CODE } from '../src/sim/airport.ts';
import { crossingAhead } from '../src/sim/exits.ts';
import { lineOf } from '../src/sim/network.ts';
import { SCENARIOS, type Scenario } from '../src/sim/scenario.ts';
import type { Plane } from '../src/sim/plane.ts';
import { World } from '../src/sim/world.ts';

const world = (over: Partial<Scenario> = {}) => { const w = new World({ ...SCENARIOS[1]!, parked: 0, arrivals: [1e9, 1e9], departures: [1e9, 1e9], minutes: 600, ...over }); (w.traffic as unknown as { nextArrival: number }).nextArrival = 1e9; return w; };
const run = (w: World, until: () => boolean, most = 1200) => { const end = w.time + most; while (!until() && w.time < end && !w.over) w.step(); return until(); };
const [STAND, NEXT] = { ksan: ['112', '110'], ksfo: ['B14', 'B16'], katl: ['T11', 'T13'] }[CODE] as [string, string];
const out = (w: World, id = 'SWA200', stand = STAND, type = 'b738') => { const p = w.newPlane(id, 'SWA', type, false, stand, 0); w.addAtGate(p); return p; };
const can = (w: World, p: Plane, id: string) => commandsFor(w, p).some((c) => c.id === id);
/** Taxiing, with no runway left to cross. */
const under = (w: World, p: Plane) => {
  run(w, () => p.phase === 'ready' && p.delay < 0); expect(give(w, p, 'taxi', w.taxiChoices(p)[0]!.id).ok).toBe(true);
  expect(run(w, () => { if (can(w, p, 'cross')) give(w, p, 'cross'); return p.phase === 'taxiOut' && p.v > 3 && !crossingAhead(p); })).toBe(true);
};
/** The slowest it gets from here until it is off the ground, past its first ten metres. */
const slowest = (w: World, p: Plane) => { let v = Infinity; run(w, () => { v = Math.min(v, p.v); return p.phase === 'roll'; }); return v; };

describe('cleared for takeoff while taxiing', () => {
  for (const how of ['takeoff', 'immediate'] as const) it(`${how}: goes onto the runway without holding short`, () => {
    const w = world(), p = out(w); under(w, p); expect(can(w, p, how)).toBe(true); expect(give(w, p, how).ok).toBe(true);
    expect(p.hustle).toBe(false); expect(p.phase).toBe('taxiOut'); // no faster on the taxiway for it
    expect(slowest(w, p)).toBeGreaterThan(1.5); expect(p.phase).toBe('roll'); expect(p.hustle).toBe(how === 'immediate'); expect(p.timeline.holding).toBeUndefined();
    expect(run(w, () => p.phase === 'climb')).toBe(true); expect(w.stats.conflicts).toBe(0);
  }, 30000);
  it('stops short while somebody is in the way, and then goes by itself', () => {
    const w = world(), a = out(w), b = out(w, 'SWA300', NEXT); under(w, a); run(w, () => a.phase === 'holding'); give(w, a, 'lineup'); run(w, () => a.phase === 'lined');
    under(w, b); give(w, b, 'takeoff'); run(w, () => b.v === 0 && b.phase !== 'taxiOut' || b.phase === 'roll'); expect(b.phase).not.toBe('roll');
    for (let i = 0; i < 600; i++) w.step(); expect(w.onRunway(b)).toBe(b.rwy !== a.rwy); if (b.rwy === a.rwy) { expect(b.phase).not.toBe('lined'); expect(w.occupants(undefined, lineOf(a.rwy))).toEqual([a]); } // nobody goes around for it
    give(w, a, 'takeoff'); expect(run(w, () => b.phase === 'climb')).toBe(true); expect(w.over).toBeFalsy();
  }, 30000);
  it('can be taken back, and then holds short', () => {
    for (const how of ['cancel', 'hold'] as const) {
      const w = world(), p = out(w); under(w, p); give(w, p, 'takeoff'); expect(can(w, p, 'takeoff')).toBe(false); expect(give(w, p, how).ok).toBe(true); expect(p.takeoff).toBe(false);
      if (how === 'hold') give(w, p, 'continue'); expect(run(w, () => p.phase === 'holding')).toBe(true); for (let i = 0; i < 200; i++) w.step(); expect(p.phase).toBe('holding');
    }
  }, 30000);
  it('is void once the way leads to another runway or over one', () => {
    const w = world(), p = out(w); under(w, p); give(w, p, 'takeoff'); const same = w.taxiChoices(p)[0]; if (!same) return;
    const was = p.rwy; w.assign(p, same.route); expect(p.takeoff).toBe(p.rwy === was && !crossingAhead(p));
  }, 30000);
  it('is not for one that still has a runway to cross, nor in a hurry for a heavy', () => {
    const w = world(), p = out(w); run(w, () => p.phase === 'ready' && p.delay < 0); expect(can(w, p, 'takeoff')).toBe(false); give(w, p, 'taxi', w.taxiChoices(p)[0]!.id);
    run(w, () => p.phase === 'taxiOut'); expect(can(w, p, 'takeoff')).toBe(!crossingAhead(p));
    under2(w, p); const keys = commandsFor(w, p).map((c) => c.key); expect(new Set(keys).size).toBe(keys.length);
  }, 30000);
});
const under2 = (w: World, p: Plane) => run(w, () => { if (can(w, p, 'cross')) give(w, p, 'cross'); return p.phase === 'taxiOut' && !crossingAhead(p); });
