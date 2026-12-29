// The few parts of Cloudflare's runtime that are used here.
export interface Statement { bind(...v: unknown[]): Statement; first<T>(): Promise<T | null>; all<T>(): Promise<{ results: T[] }>; run(): Promise<{ meta: { changes: number } }> }
export interface Database { prepare(sql: string): Statement; batch(s: Statement[]): Promise<{ meta: { changes: number } }[]> }
export interface Env {
  DB: Database;
  EMAIL: { send(m: { to: string; from: { email: string; name: string }; subject: string; text: string; html: string }): Promise<unknown> };
  /** Codes asked for, and tried, from one address on the internet. */
  LIMIT: { limit(o: { key: string }): Promise<{ success: boolean }> };
}
/** Something the player is told, in plain words. */
export class Refused extends Error { readonly status: number; constructor(status: number, words: string) { super(words); this.status = status; } }
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
