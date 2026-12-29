// How much there is to do, from 1 to 10, now and through the next hour. Ten is the busiest stretch of this airport's real day.
import { clamp, lerp } from './geom.ts';
import { ALL } from './traffic.ts';
import type { World } from './world.ts';

/** Minutes between two looks ahead, and how many there are, the first of them now. */
export const EVERY = 10, LOOKS = 7;
/** Flights this many seconds either side of a moment count towards it. */
const AROUND = 600;
const DAY = 86400, HOUR = 3600;

/** Flights an hour by the timetable, around a time of day. */
const booked = (at: number): number => ALL.filter((f) => Math.abs(((((f.at - at + DAY / 2) % DAY) + DAY) % DAY) - DAY / 2) <= AROUND).length * (HOUR / (2 * AROUND));
const MOST = Math.max(...Array.from({ length: DAY / 300 }, (_, i) => booked(i * 300)));
/** And at the pace a shift sets for itself, which quickens as it goes on. */
function paced(w: World, ahead: number): number {
  const { arrivals, departures, minutes } = w.scenario, on = Math.min(1, (w.time + ahead) / (Math.min(minutes, 40) * 60));
  return HOUR / lerp(...arrivals, on) + HOUR / lerp(...departures, on);
}

/** From now on, one for every ten minutes; null once the shift is over. A line of departures counts too, and is taken to be gone within the hour. */
export function busyness(w: World): (number | null)[] {
  const left = w.scenario.minutes * 60 - (w.time - w.opened), line = w.traffic.line * (HOUR / (2 * AROUND));
  return Array.from({ length: LOOKS }, (_, i) => {
    const ahead = i * EVERY * 60; if (ahead > left) return null;
    const flights = w.scenario.asScheduled ? booked(w.clock + ahead) : paced(w, ahead);
    return clamp(Math.round((10 * (flights + line * (1 - i / (LOOKS - 1)))) / MOST), 1, 10);
  });
}
