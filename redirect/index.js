// The game's first address, atc.n3el.dev, sends everyone to the same page at atc3d.app.
export default {
  fetch(request) {
    const { pathname, search } = new URL(request.url);
    return new Response(null, { status: 301, headers: { Location: `https://atc3d.app${pathname}${search}`, 'Cache-Control': 'public, max-age=3600' } });
  },
};
