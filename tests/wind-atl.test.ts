// Atlanta in the wind: it turns round for an east wind, and stays as it is for the rest.
import { expect, it } from 'vitest';

process.env.AIRPORT = 'katl';
it('works into the wind, and turns to the east only on the days that bring it', async () => {
  const { dayOf, flowAt, skyAt } = await import('../src/sim/weather.ts'), { against, shut } = await import('../src/sim/wind.ts'), { FLOWS } = await import('../src/sim/network.ts'), east = new Set<string>();
  for (let seed = 1; seed < 40; seed++) for (let t = 0; t < 86400; t += 900) {
    const flow = flowAt(seed, t); if (flow === 'east') east.add(dayOf(seed, t).id);
    expect(against(skyAt(seed, t), FLOWS[flow]!.arrive[0]!), `${seed} at ${t / 3600}`).toBeGreaterThan(-11); expect(shut(flow)).toEqual([]);
  }
  expect([...east].sort()).toEqual(['front', 'wedge']);
}, 30000);
