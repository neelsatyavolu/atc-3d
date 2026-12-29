// When the wind closes some runways while the others work on: planes on their way to a closed one are sent to one that is open.
import { give } from '../commands/commands.ts';
import { atCrossing, beyond, crossingAhead } from './exits.ts';
import { CONNECTORS, type Line, lineNamed, lineOf } from './network.ts';
import type { Plane } from './plane.ts';
import type { World } from './world.ts';

/** On its way to a runway that takeoffs no longer use. */
const astray = (w: World, p: Plane): boolean => !p.arrival && !w.flow.depart.includes(p.rwy);
/** Those already at the runway cannot turn round, so they still leave from it, and so do those who find no way out of the line. */
export function divert(w: World): void {
  for (const p of w.planes) {
    if (!astray(w, p)) continue;
    if (p.phase === 'gate' || p.phase === 'push' || p.phase === 'ready' && !p.routed && !w.scenario.assist) { p.rwy = w.mustUse(p) ?? w.flow.depart[0]!; continue; }
    if (p.phase !== 'ready' && p.phase !== 'taxiOut' || p.holdPosition) continue; // told to hold: it stays until the controller lets it go
    const bound = (end: string) => w.planes.filter((q) => !q.arrival && q.routed && q.rwy === end && q.phase !== 'climb').length;
    const open = w.taxiChoices(p).filter((c) => !w.routeBlocked(p, c.route)).map((c) => ({ id: c.id, others: bound(w.endAt(c.target.slice(2))) })).sort((a, b) => a.others - b.others)[0];
    if (open) { give(w, p, 'taxi', open.id); return; } // one at a time, as the radio allows
  }
}
/** Nobody lands on it, leaves from it or is on the way to it. */
export const idle = (w: World, l: Line): boolean => w.shut.includes(l) && !w.planes.some((p) => !p.arrival && lineOf(p.rwy) === l && (['taxiOut', 'holding', 'entering', 'lined', 'roll'].includes(p.phase) || p.phase === 'climb' && p.alt < 180));
/** A runway out of use is just another piece of ground: planes cross it without asking. */
export function crossIdle(w: World, p: Plane): void {
  const near = crossingAhead(p); if (!near || !(p.routed || w.scenario.assist) || p.holdPosition || !atCrossing(p)) return;
  if (idle(w, lineNamed(CONNECTORS[near.id.slice(2)]!.line)) && !beyond(w, p)) w.cross(p);
}
