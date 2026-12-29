import { describe, expect, it } from 'vitest';
import { busyness, LOOKS } from '../src/sim/busy.ts';
import { OPEN, openShift, SCENARIOS } from '../src/sim/scenario.ts';
import { World } from '../src/sim/world.ts';
import { turn } from '../src/ui/meter.ts';

const at = (hour: number) => new World({ ...openShift(OPEN), start: hour * 3600 }, 4);
describe('how busy it is', () => {
  it('runs from 1 in the dead of night to 10 at the busiest of the day', () => {
    const day = Array.from({ length: 144 }, (_, i) => busyness({ ...at(0), clock: i * 600, scenario: openShift(OPEN), traffic: { line: 0 } } as unknown as World)[0]!);
    expect(Math.min(...day)).toBe(1); expect(Math.max(...day)).toBeGreaterThanOrEqual(9); expect(day[18]).toBe(1);
  });
  it('sees the hour ahead as it will be when it comes', () => {
    const now = busyness(at(8)), later = busyness(at(9)); expect(now).toHaveLength(LOOKS); expect(now[6]).toBe(later[0]);
  });
  it('counts a line of departures, less and less of it as the hour goes on', () => {
    const w = at(9), calm = busyness(w), long = busyness({ scenario: w.scenario, time: w.time, opened: w.opened, clock: w.clock, traffic: { line: 6 } } as unknown as World);
    expect(long[0]!).toBeGreaterThan(calm[0]!); expect(long[6]).toBe(calm[6]);
  });
  it('says nothing about the time after a shift', () => {
    const w = new World(SCENARIOS.find((s) => s.minutes === 15)!, 4); expect(busyness(w).map((l) => l === null)).toEqual([false, false, true, true, true, true, true]);
  });
  it('tells of the biggest change ahead, and not of a small one', () => {
    expect(turn([4, 5, 8, 3, 6, 4, 4])).toEqual({ level: 8, in: 1200 }); expect(turn([6, 5, 3, 6, 6, 6, 7])).toEqual({ level: 3, in: 1200 }); expect(turn([5, 6, 5, 4, 5, null, null])).toBeNull();
  });
});
