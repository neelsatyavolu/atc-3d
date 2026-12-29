"""Paint that the survey of San Francisco lost, traced from the public aerial photograph (USGS, tools/fetch-imagery.py) and set to the survey's own lines beside it. Metres.
paint.py paints the lines. Run by itself, after surfaces.py, it paints the islands green: AIRPORT=ksfo missing.py, then tools/small_pictures.py world-sfo   (needs numpy, shapely, Pillow)"""
import numpy as np, shapely
# the middle of a taxiway: where Z leaves the dark asphalt at the north-west corner, both ways; and from A across to B, west of 1L
MIDDLE = [[[-204.6, -121.6], [-195.6, -126.6], [-187.0, -131.6], [-178.0, -135.2], [-168.6, -136.9], [-154.2, -138.1], [-129.0, -141.4], [-111.0, -143.5], [-94.8, -145.0]],
  [[-195.6, -126.6], [-190.6, -130.9], [-183.9, -139.9], [-177.6, -150.7], [-165.0, -172.3], [-148.8, -197.9], [-142.5, -205.8], [-138.0, -211.6]],
  [[1678.6, 546.2], [1684.9, 554.1], [1694.8, 560.9], [1704.5, 564.6], [1717.3, 568.8], [1726.0, 571.5], [1733.0, 574.5]]]
# the edge of a taxiway, a double line: the tip of the long island there
EDGE = [[[1688.3, 526.8], [1690.0, 527.4], [1692.1, 527.6], [1694.5, 526.8], [1696.4, 525.2]]]
# the small island beside it, of which the survey has only parts, and the bars across the green
ISLE = [[1731.5, 531.5], [1727.8, 537.2], [1724.8, 545.1], [1723.3, 554.3], [1727.8, 557.0], [1733.8, 559.1], [1739.0, 560.0], [1743.7, 559.8], [1742.2, 550.4], [1739.8, 543.6], [1736.0, 536.9]]
BARS = [[[1731.7, 532.5], [1732.0, 539.9]], [[1724.9, 543.8], [1732.9, 546.0]], [[1723.6, 554.1], [1730.5, 550.8]], [[1732.6, 558.8], [1734.7, 551.9]], [[1743.1, 559.2], [1737.4, 554.3]], [[1740.8, 545.4], [1733.0, 548.3]], [[1691.0, 519.2], [1692.5, 526.7]], [[1692.5, 518.1], [1699.7, 520.7]]]
TRIANGLE = [[-150.6, -167.6], [-140.7, -151.8], [-161.1, -150.0]]  # its lines are there, its green is not
WIDE, STRIPE, BAR = .29, .15, .9

def smooth(p, closed=False):
    """Rounds the corners off a line; its ends stay."""
    p = np.array(p, float)
    for _ in range(3):
        q = np.concatenate([p, p[:1]]) if closed else p; a, b = q[:-1], q[1:]; r = np.stack([.75 * a + .25 * b, .25 * a + .75 * b], 1).reshape(-1, 2); p = r if closed else np.concatenate([p[:1], r[1:-1], p[-1:]])
    return p

def isle(): return shapely.Polygon(smooth(ISLE, True))

def lines():
    double = lambda l: l.buffer(1.5 * STRIPE, cap_style='flat').difference(l.buffer(.5 * STRIPE))
    return [shapely.linestrings(smooth(p)).buffer(WIDE / 2, cap_style='flat') for p in MIDDLE] + [q for p in EDGE for q in shapely.get_parts(double(shapely.linestrings(smooth(p))))] + list(shapely.get_parts(double(isle().exterior))) + [shapely.linestrings(p).buffer(BAR / 2, cap_style='flat') for p in BARS]

def main():
    from PIL import Image
    from ground import RECT, WORLD
    f = WORLD + '/field.webp'; a = np.array(Image.open(f).convert('RGB')); x0, z0, w, h = RECT; m = w / a.shape[1]
    # nothing else is green within this far of the small island: what is there was a guess at it
    for shape, clear in ((isle(), 14), (shapely.Polygon(TRIANGLE), 0)):
        gx, gz = np.meshgrid(np.arange(a.shape[1]) * m + m / 2 + x0, np.arange(a.shape[0]) * m + m / 2 + z0); b = shape.buffer(16).bounds; i = np.nonzero((gx > b[0]) & (gx < b[2]) & (gz > b[1]) & (gz < b[3])); at = shapely.points(gx[i], gz[i])
        green = np.clip(128 + 8 * np.where(shapely.contains(shape, at), 1, -1) * shapely.distance(shape.exterior, at), 0, 255).round(); old = a[..., 2][i]; near = shapely.distance(shape, at) < clear; a[(*i, np.full(len(i[0]), 2))] = np.where(near, green, np.maximum(old, green))
    Image.fromarray(a).save(f, lossless=True, quality=100, method=6)

if __name__ == '__main__': main()
