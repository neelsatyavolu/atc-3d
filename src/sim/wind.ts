// Which way the wind blows, and which runways it leaves open.
import { CODE } from './airport.ts';
import { BEARING, FLOWS, LINES, type Line, type RunwayEnd, heading, lineOf } from './network.ts';
import type { Sky } from './weather.ts';

const RAD = Math.PI / 180;
/** Degrees that a compass points east of north here. Runways and winds are named by the compass. */
const EAST = { ksan: 11, ksfo: 13, katl: -5 }[CODE];
/** The compass bearing of a takeoff or landing. */
export const bearing = (end: RunwayEnd): number => (BEARING + heading(end) / RAD - EAST + 720) % 360;
/** Where the wind comes from, as an angle on the airport's map. */
export const windward = (s: Sky): number => (s.from + EAST - BEARING) * RAD;
/** Knots against a plane that uses this end; negative from behind. */
export const against = (s: Sky, end: RunwayEnd): number => s.wind * Math.cos((s.from - bearing(end)) * RAD);
/** Knots in the gusts. */
export const gusts = (s: Sky): number => s.wind * (1 + 0.6 * s.gust);
/** Knots from the side, in the gusts. */
export const across = (s: Sky, end: RunwayEnd): number => Math.abs(gusts(s) * Math.sin((s.from - bearing(end)) * RAD));

/** The most wind from behind and from the side that a runway stays in use with, in knots; less on wet paving. Where no runway is within them, planes use the one that suits the wind best. */
const DRY = { behind: 6, side: 24 }, WET = { behind: 4, side: 18 };
/** So much less before one that has closed is opened again: or it would go back and forth with every gust. */
const EASED = { behind: 4, side: 5 };
export function usable(s: Sky, end: RunwayEnd, inUse: boolean): boolean {
  const most = s.rain > 0.1 ? WET : DRY, less = inUse ? { behind: 0, side: 0 } : EASED;
  return -against(s, end) <= most.behind - less.behind && across(s, end) <= most.side - less.side;
}
/** In low cloud or fog nobody at San Francisco sees the plane beside them, so only one of the 28s takes landings. */
const low = (s: Sky, already: boolean): boolean => (already ? s.fog > 0.25 || s.cloud > 0.84 : s.fog > 0.35 || s.cloud > 0.88);

/** The way each airport works unless the wind is against it. */
export const USUAL = { ksan: '27', ksfo: 'west', katl: 'west' }[CODE];
/** The way it should work in this weather, given how it does now. */
export function flowFor(s: Sky, now: string): string {
  if (CODE === 'ksfo') {
    const ones = usable(s, '01L', now === 'west' || now === 'fog'), one = low(s, FLOWS[now]!.arrive.length < 2);
    return ones ? (one ? 'fog' : 'west') : one ? '28s low' : '28s';
  }
  const other = FLOWS[USUAL]!.turnsTo!, fine = (flow: string) => usable(s, FLOWS[flow]!.arrive[0]!, now === flow);
  return fine(USUAL) ? USUAL : fine(other) || now === other ? other : now;
}

const ends = (flow: string): RunwayEnd[] => [...new Set([...FLOWS[flow]!.arrive, ...FLOWS[flow]!.depart])];
/** Does any runway change direction? Then the airport has to be emptied first; otherwise one way can follow the other at once. */
export const turns = (a: string, b: string): boolean => ends(b).some((e) => ends(a).some((o) => o !== e && lineOf(o) === lineOf(e)));
/** The runways nobody uses when the airport works this way. */
export const shut = (flow: string): Line[] => LINES.filter((l) => !ends(flow).some((e) => lineOf(e) === l));
/** What planes call a runway that is not in use just now. */
export const usualEnd = (l: Line): RunwayEnd => Object.keys(FLOWS).flatMap(ends).find((e) => lineOf(e) === l) ?? l.high;
