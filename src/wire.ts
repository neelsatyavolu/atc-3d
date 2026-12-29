// A saved shift as compressed bytes, to send to the account and back. JSON has no word for some of what a world holds
// (undefined, infinity, minus zero, rows of small floats); those go under a sign of their own.
const SIGN = '$';
const out = (v: unknown): unknown => {
  if (v === undefined) return { [SIGN]: 'none' };
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? v : { [SIGN]: Object.is(v, -0) ? '-0' : String(v) };
  if (v instanceof Float32Array) return { [SIGN]: 'f32', v: [...v].map(out) };
  if (Array.isArray(v)) return v.map(out);
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)])) : v;
};
const back = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(back);
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  if (!(SIGN in o)) return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, back(x)]));
  return o[SIGN] === 'none' ? undefined : o[SIGN] === 'f32' ? Float32Array.from((o.v as unknown[]).map((x) => back(x) as number)) : Number(o[SIGN]);
};
const through = async (b: Blob, t: CompressionStream | DecompressionStream): Promise<Blob> => new Response(b.stream().pipeThrough(t)).blob();
export const pack = (v: unknown): Promise<Blob> => through(new Blob([JSON.stringify(out(v))]), new CompressionStream('gzip'));
export const unpack = async (b: Blob): Promise<unknown> => back(JSON.parse(await (await through(b, new DecompressionStream('gzip'))).text()));
