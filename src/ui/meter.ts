// How busy it is, from 1 to 10, and a bar for every ten minutes of the hour to come.
import { busyness, EVERY } from '../sim/busy.ts';
import type { World } from '../sim/world.ts';
import { cls, h, text } from './dom.ts';

const time = (s: number): string => { const m = Math.floor(s / 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

/** The biggest change ahead, if there is one worth telling. */
export function turn(levels: readonly (number | null)[]): { level: number; in: number } | null {
  const now = levels[0]!; let best = 0;
  levels.forEach((l, i) => { if (l !== null && Math.abs(l - now) > Math.abs(levels[best]! - now)) best = i; });
  return Math.abs(levels[best]! - now) < 2 ? null : { level: levels[best]!, in: best * EVERY * 60 };
}

export class Meter {
  private readonly level = h('b.code'); private readonly next = h('span.next');
  private readonly bars = h('span.bars', { 'aria-hidden': 'true' });
  readonly root = h('span.busy', { role: 'img' }, h('span.name', {}, 'Busy'), h('span', {}, this.level, h('span.of.code', {}, '/10')), this.bars, this.next);
  private last = '';

  draw(w: World): void {
    const levels = busyness(w), at = Math.floor(w.clock / 60), key = `${at} ${levels.join()}`; if (key === this.last) return; this.last = key;
    const now = levels[0]!, t = turn(levels), when = t && time(w.clock + t.in);
    text(this.level, String(now)); text(this.next, t ? `${t.level} by ${when}` : 'steady');
    this.bars.replaceChildren(...levels.map((l) => { const b = h('i'); b.style.height = `${(l ?? 0) * 10}%`; cls(b, 'none', l === null); return b; }));
    const said = `Busyness ${now} of 10. ${t ? `${t.level > now ? 'Rises' : 'Falls'} to ${t.level} by ${when}` : 'Stays about the same'}`;
    this.root.setAttribute('aria-label', said);
    this.root.title = `${said}\n${levels.flatMap((l, i) => (l === null ? [] : `${i ? time(w.clock + i * EVERY * 60) : 'Now'}  ${l}`)).join('\n')}`;
  }
}
