// The account on the title screen: signing in with a code, what is kept, and which of two shifts goes on.
import * as account from '../account.ts';
import type { Code } from '../sim/airport.ts';
import { AIRPORTS } from '../sim/airport.ts';
import { h } from './dom.ts';

const clock = (s: number) => `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
const city = (c: Code): string => AIRPORTS.find((a) => a.code === c)!.city;
const day = (at: number): string => new Date(at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** Two shifts at one airport, played apart. `again` draws the title anew. */
export function choiceRows(again: () => void): HTMLElement[] {
  return account.undecided().map((x) => {
    const said = h('p.fine', { role: 'status' }), box = h('div.settings.which', {}, h('b', {}, `You have two open shifts at ${city(x.airport)}`), h('p.fine', {}, 'Choose the one to go on with. The other is deleted.'));
    const pick = (name: string, s: { at: number; clock: number; score: number }, keep: 'here' | 'there') => h('button.cmd', { type: 'button', onclick: () => { said.textContent = 'One moment'; account.decide(x, keep).then(again, (e: Error) => { if (account.undecided().includes(x)) said.textContent = e.message; else again(); }); } }, h('span', {}, name), h('span.code', {}, `${clock(s.clock)}, ${Math.round(s.score)}`), h('small', {}, `saved ${day(s.at)}`));
    box.append(pick('This browser', x.here, 'here'), pick('Your account', x.there, 'there'), said); return box;
  });
}

export function accountRows(again: () => void): HTMLElement[] {
  const panel = h('div.settings.account', { hidden: true }), me = account.email(), said = h('p.fine', { role: 'status' });
  const open = h('button.shift', { type: 'button', 'aria-expanded': 'false', onclick: () => { panel.hidden = !panel.hidden; open.setAttribute('aria-expanded', String(!panel.hidden)); if (!panel.hidden) { panel.scrollIntoView({ block: 'nearest' }); panel.querySelector('input')?.focus({ preventScroll: true }); } } }, h('b', {}, me ? 'Your account' : 'Save your progress'), h('span', {}, me ?? 'Sign in with your email, and play on from any computer'));
  /** One thing at a time, with its buttons off until it is done. */
  const run = async (what: () => Promise<void>): Promise<boolean> => {
    const all = [...panel.querySelectorAll('button')]; for (const b of all) b.disabled = true; said.textContent = 'One moment';
    try { await what(); said.textContent = ''; return true; } catch (e) { said.textContent = (e as Error).message; return false; } finally { for (const b of all) b.disabled = false; }
  };
  const act = (name: string, what: () => void, kind = 'cmd') => h(`button.${kind}`, { type: 'button', onclick: what }, name);
  const askEmail = (value = '') => {
    const at = h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true, maxLength: 254, placeholder: 'you@example.com', value });
    let warned = '';
    panel.replaceChildren(h('form', { onsubmit: (e: Event) => { e.preventDefault(); const whose = account.former(at.value);
      if (whose && warned !== at.value) { warned = at.value; said.textContent = `This browser still holds the progress of ${whose}. Signing in with another address removes it here; what that account saved stays in it. Press again to go on.`; return; }
      void run(() => account.askCode(at.value)).then((ok) => { if (ok) askCode(at.value.trim()); }); } }, h('label', {}, 'Email', at), h('button.cmd.main', { type: 'submit' }, 'Send me a code')), said,
      h('p.fine', {}, 'Your best scores, movements and open shifts here go into the account. We keep those and your email, and nothing else. You can delete it at any time.'));
  };
  const askCode = (to: string) => {
    const code = h('input.code', { type: 'text', name: 'code', inputMode: 'numeric', autocomplete: 'one-time-code', required: true, maxLength: 7, placeholder: '000000' });
    panel.replaceChildren(h('p.fine', {}, `We sent a code to ${to}. It can take a minute, and may land in spam.`), h('form', { onsubmit: (e: Event) => { e.preventDefault(); void run(() => account.signIn(to, code.value)).then((ok) => { if (ok || account.email()) again(); }); } }, h('label', {}, 'Code', code), h('button.cmd.main', { type: 'submit' }, 'Sign in')), said,
      h('p.fine', {}, act('Use another address or send a new code', () => askEmail(to), 'link'))); code.focus({ preventScroll: true });
  };
  if (!me) askEmail();
  else {
    const sure = h('div.row', { hidden: true }, act('Delete my account', () => void run(account.erase).then((ok) => { if (ok) again(); }), 'cmd.danger'), act('Keep it', () => { sure.hidden = true; said.textContent = ''; }));
    panel.append(h('p.fine', {}, 'Your best scores, movements and open shifts are saved here and in your account. Sign in on another computer to play on.'),
      h('div.row', {}, act('Sign out', () => void run(account.signOut).then((ok) => { if (ok) again(); }))), sure, said, h('p.fine', {}, act('Delete account', () => { sure.hidden = false; said.textContent = 'This deletes what the account keeps, for good. This browser keeps its own copy.'; }, 'link')));
  }
  return [open, panel];
}
