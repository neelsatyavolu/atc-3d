// The weather of a shift. Most keep one sky throughout; an open shift can have a whole day of it, planned ahead from its seed:
// fog that burns off, rain that comes through, a wind that turns the airport round or closes some of its runways.
import { KT } from './aircraft.ts';
import { DAYS, type Day, type Key, NIGHT, varied } from './days.ts';
import { divert } from './divert.ts';
import { FLOWS, type Line } from './network.ts';
import { USUAL, bearing, flowFor, gusts, shut, turns, usualEnd } from './wind.ts';
import { STEP, type World } from './world.ts';

/** `cloud`, `fog`, `rain` and `gust` from 0 to 1; `wind` in knots, and `from` where it comes from by the compass, in degrees. */
export interface Sky { cloud: number; fog: number; rain: number; from: number; wind: number; gust: number }

const HOUR = 3600, DAY = 24 * HOUR, RAD = Math.PI / 180;

const kindOfDay = (seed: number, n: number): Day => { const at = (seed % 997) + 997; return DAYS[(at + n * (1 + (at % (DAYS.length - 1)))) % DAYS.length]!; };
/** From which second of the day the airport works which way. */
type Turns = readonly (readonly [at: number, flow: string])[];
const planned = new Map<string, { day: Day; flows: Turns }>();
/** The plan of one day: worked out once, and the same whoever asks. */
function planOf(seed: number, clock: number): { day: Day; flows: Turns } {
  const n = Math.floor(clock / DAY), key = `${seed} ${n}`, known = planned.get(key); if (known) return known;
  const day = varied(kindOfDay(seed, n), Math.imul(seed + 1, 73856093) ^ Math.imul(n + 1, 19349663)), plan = { day, flows: turnsOf((t) => skyOf(day, seed, n * DAY + t)) };
  if (planned.size > 40) planned.clear();
  planned.set(key, plan); return plan;
}
/** Seconds between two looks at the wind, how long it has to last before anybody acts on it, and the least time between two changes. */
const LOOK = 300, LASTS = 600, STAYS = 2400;
function turnsOf(sky: (t: number) => Sky): Turns {
  const out: [number, string][] = [[0, USUAL]];
  for (let t = LOOK; t < DAY; t += LOOK) {
    const [since, now] = out.at(-1)!, next = flowFor(sky(t), now);
    if (next !== now && (t - since >= STAYS || since === 0) && flowFor(sky(t + LASTS), now) === next) out.push([t, next]);
  }
  return out;
}
/** The plan of the day that begins at the last midnight: never the same kind twice running. */
export const dayOf = (seed: number, clock: number): Day => planOf(seed, clock).day;
/** Slow swings about what is planned, from -1 to 1: no wind keeps quite still. */
const swing = (seed: number, clock: number, minutes: number): number => 0.6 * Math.sin(clock / (minutes * 9.5) + seed) + 0.4 * Math.sin(clock / (minutes * 4.1) + seed * 1.7);
function skyOf({ keys }: Day, seed: number, clock: number): Sky {
  const h = (clock % DAY) / HOUR, all: readonly Key[] = [[0, ...NIGHT], ...keys, [24, ...NIGHT]], i = all.findIndex((k) => k[0] > h), a = all[i - 1]!, b = all[i]!, f = (h - a[0]) / (b[0] - a[0]);
  const mix = (x: number, y: number) => x + (y - x) * f, along = (way: (r: number) => number) => mix(way(a[4] * RAD) * a[5], way(b[4] * RAD) * b[5]); // a wind that turns right round dies down on the way
  const north = along(Math.cos), east = along(Math.sin), edge = Math.min(1, h, 24 - h); // midnight itself is always the same
  return { cloud: mix(a[1], b[1]), fog: mix(a[2], b[2]), rain: mix(a[3], b[3]), gust: mix(a[6], b[6]), from: (Math.atan2(east, north) / RAD + 6 * edge * swing(seed, clock, 11) + 720) % 360, wind: Math.hypot(north, east) * (1 + 0.07 * edge * swing(seed + 5, clock, 7)) };
}
export const skyAt = (seed: number, clock: number): Sky => skyOf(dayOf(seed, clock), seed, clock);
export const flowAt = (seed: number, clock: number): string => planOf(seed, clock).flows.findLast(([at]) => at <= clock % DAY)![1];
/** The wind as the tower reads it out: to the nearest ten degrees, 360 for north. */
export function windText(w: World): string {
  if (!w.scenario.changes) return `wind ${w.end.slice(0, 2)}0° ${Math.max(0, Math.round(w.headwind / KT))} kt`;
  const { sky } = w, from = Math.round(sky.from / 10) * 10 || 360, kt = Math.round(sky.wind), most = Math.round(gusts(sky));
  return kt < 2 ? 'wind calm' : `wind ${String(from).padStart(3, '0')}° ${kt} kt${most - kt >= 5 ? `, gusts ${most}` : ''}`;
}

export type Kind = 'fog' | 'mist' | 'heavy rain' | 'rain' | 'light rain' | 'overcast' | 'some cloud' | 'clear';
export const kindOf = (s: Sky): Kind => (s.fog > 0.5 ? 'fog' : s.rain > 0.6 ? 'heavy rain' : s.rain > 0.25 ? 'rain' : s.rain > 0.04 ? 'light rain' : s.fog > 0.18 ? 'mist' : s.cloud > 0.7 ? 'overcast' : s.cloud > 0.3 ? 'some cloud' : 'clear');
/** What of it matters to the work. */
const matter = (s: Sky): 'fog' | 'rain' | 'dry' => (s.fog > 0.5 ? 'fog' : s.rain > 0.04 ? 'rain' : 'dry');

const about = (clock: number): string => { const m = Math.round((clock % DAY) / 300) * 5; return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const lands = (flow: string): string => { const { arrive } = FLOWS[flow]!; return arrive.length > 1 ? `Runways ${arrive.join(' and ')}` : `Runway ${arrive[0]}`; };
/** The next change that matters, up to four hours ahead. */
export function outlook(w: World): string | null {
  if (!w.scenario.changes) return null;
  const now = matter(w.sky), flow = w.turnTo ?? w.flowName, closed = shut(flow);
  for (let t = w.clock + 60; t < w.clock + 4 * HOUR; t += 60) {
    const then = matter(skyAt(w.skySeed, t)), next = flowAt(w.skySeed, t);
    if (turns(flow, next)) return `${lands(next)} from about ${about(t)}`;
    const less = shut(next); if (less.length !== closed.length) return less.length ? `${named(less)} closed from about ${about(t)}` : `${named(closed)} open about ${about(t)}`;
    if (then !== now) return now === 'dry' || then !== 'dry' ? `${then === 'fog' ? 'Fog' : 'Rain'} from about ${about(t)}` : `${now === 'fog' ? 'Fog lifts' : 'Rain ends'} about ${about(t)}`;
  }
  return null;
}
const named = (lines: readonly Line[], first = 'R'): string => `${first}unway${lines.length > 1 ? 's' : ''} ${lines.map(usualEnd).join(' and ')}`;

const TELLS: Readonly<Record<string, string>> = {
  'dry fog': 'Fog is on the field', 'rain fog': 'Fog is on the field', 'fog dry': 'The fog has lifted', 'dry rain': 'Rain has reached the airport. Landing planes need longer to stop', 'fog rain': 'Rain has reached the airport. Landing planes need longer to stop', 'rain dry': 'The rain has passed. The runway dries over the next few minutes',
};
/** Seconds ahead that the tower hears of a turn. */
const NOTICE = 600;
const CLOSING = 'closing';

/** The sky of this moment, and what it means for the runways. */
export function stepWeather(w: World, tick: number): void {
  if (w.scenario.changes && tick % 40 === 0) {
    const was = matter(w.sky); w.sky = skyAt(w.skySeed, w.clock); const now = matter(w.sky);
    if (was !== now) { w.note('sky', [], TELLS[`${was} ${now}`]!, 0); w.toldOf = null; }
    const soon = matter(skyAt(w.skySeed, w.clock + NOTICE)); if (soon !== now && soon !== 'dry' && w.toldOf !== soon) { w.toldOf = soon; w.note('sky', [], soon === 'fog' ? 'Fog is rolling in, and reaches the field in about ten minutes' : 'Rain is on its way, and reaches the field in about ten minutes', 0); }
    w.headwind = w.headwindOn(w.end);
  }
  if (tick % 20 === 0) { const to = Math.min(1, w.sky.rain * 2.2), s = STEP * 20; w.wet += (to - w.wet) * Math.min(1, s / (to > w.wet ? 90 : 480)); if (w.wet < 0.004) w.wet = 0; }
  if (tick % 20 === 0 || w.turning !== null) turnRunway(w);
  if (tick % 20 === 0 && shut(w.flowName).length) divert(w);
}

/** Which way the airport should work just now. */
function wanted(w: World): string {
  const { switchAt, runway, changes } = w.scenario;
  if (changes) return flowAt(w.skySeed, w.clock);
  return switchAt !== null && w.time - w.opened >= switchAt ? FLOWS[runway]!.turnsTo ?? w.flowName : w.flowName;
}
/** The wind turns: everyone already on the way uses the old runway, then the airport reverses. */
function turnRunway(w: World): void {
  if (w.scenario.changes && w.turning === null) {
    const soon = flowAt(w.skySeed, w.clock + NOTICE);
    if (turns(w.flowName, soon)) { if (w.warnedOf !== soon) { w.warnedOf = soon; w.note('sky', [], `The wind is turning. ${lands(soon)} opens in about ten minutes`, 0); } }
    else if (shut(soon).length && !shut(w.flowName).length && w.warnedOf !== CLOSING) { w.warnedOf = CLOSING; w.note('sky', [], `The wind is getting too strong for ${named(shut(soon), 'r')}, which close in about ten minutes`, 0); }
  }
  const next = w.turnTo ?? wanted(w); if (next === w.flowName) return;
  if (!turns(w.flowName, next)) {
    const was = w.flow, open = shut(w.flowName), closed = shut(next); w.flowName = next; w.flow = FLOWS[next]!; w.warnedOf = null;
    if (w.flow.arrive.length !== was.arrive.length) w.note('sky', [], w.flow.arrive.length < was.arrive.length ? `Low cloud: from now on planes land on ${w.end} only` : `The cloud is up again: planes land on ${w.flow.arrive.join(' and ')}`, 0);
    if (closed.length > open.length) w.note('sky', [], `Too much wind: ${named(closed, 'r')} are closed. Takeoffs move to ${[...w.flow.depart].sort().join(' and ')}; planes already at the old runways may still go`, 0);
    if (closed.length < open.length) { w.note('sky', [], `The wind has eased: ${named(open, 'r')} are open again for takeoffs`, 0); for (const p of w.planes) if (!p.arrival && p.phase === 'gate') p.rwy = w.mustUse(p) ?? w.flow.depart[0]!; }
    return;
  }
  if (w.turning === null) {
    w.turning = w.time; w.turnTo = next; w.traffic.paused = true;
    w.note('switch', [], `Wind turning. Clear everyone on runway ${w.end}, then runway ${FLOWS[next]!.arrive[0]} opens`, 0);
  }
  if (!w.scenario.changes) w.headwind = Math.max(-4 * KT, w.headwind - STEP * 0.03);
  const busy = w.planes.some((p) => !['gate', 'parked', 'taxiIn', 'climb'].includes(p.phase) || p.phase === 'climb' && p.alt < 180);
  const crossing = w.planes.some((p) => p.phase === 'taxiIn' && p.drive?.nodes.some((n, i) => n.id.startsWith('H:') && n.s > p.drive!.s && p.drive!.nodes[i + 1]?.id.startsWith('H:')));
  if (busy || crossing) return;
  const took = w.time - w.turning, bonus = Math.max(50, Math.round((420 - took) / 10) * 10);
  w.turning = w.turnTo = w.warnedOf = null;
  w.flowName = next; w.flow = FLOWS[next]!;
  for (const p of w.planes) if (p.phase !== 'climb') p.rwy = w.flow.depart[0]!;
  if (!w.scenario.changes) w.sky = { ...w.sky, from: bearing(w.end) };
  w.headwind = w.scenario.changes ? w.headwindOn(w.end) : w.scenario.wind * KT;
  w.traffic.paused = false;
  w.traffic.hurry();
  w.note('switch', [], `Runway ${w.end} is open`, bonus);
}
/** How well tyres hold: a wet runway takes a good quarter off the braking. */
export const grip = (w: World): number => 1 - 0.28 * w.wet;
