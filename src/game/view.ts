/**
 * What the player can see, in world units. The fight has to happen inside this
 * box: on a phone the old 1:1 camera showed 206 px to each side while guns
 * reached 520, so most enemies died off screen. Spawns, targeting and shot
 * range all read the same numbers as the camera. Pure.
 */

/** World px the narrow side of the screen should span. */
export const VIEW_SPAN = 540;
/** Never shrink the art below this, or hulls stop reading on a small phone. */
export const MIN_ZOOM = 0.7;

export function viewZoom(w: number, h: number): number {
  return Math.max(MIN_ZOOM, Math.min(1, Math.min(w, h) / VIEW_SPAN));
}

export interface View {
  cx: number;
  cy: number;
  hw: number;
  hh: number;
}

export function inView(v: View, x: number, y: number, pad = 0): boolean {
  return Math.abs(x - v.cx) <= v.hw + pad && Math.abs(y - v.cy) <= v.hh + pad;
}

/**
 * The point just outside the view in direction `ang`. Anything spawned here
 * walks on screen about a second later, from any side. Near the edge of the
 * world it flips to the open side, so nothing pops in on top of the player.
 */
export function entryPoint(v: View, ang: number, margin: number, world: number): { x: number; y: number } {
  const at = (a: number) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const t = Math.min((v.hw + margin) / (Math.abs(c) || 1e-6), (v.hh + margin) / (Math.abs(s) || 1e-6));
    return { x: v.cx + c * t, y: v.cy + s * t };
  };
  const inside = (p: { x: number; y: number }) => p.x >= 30 && p.y >= 30 && p.x <= world - 30 && p.y <= world - 30;
  for (const turn of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
    const p = at(ang + turn);
    if (inside(p)) return p;
  }
  const p = at(ang);
  return { x: Math.max(30, Math.min(world - 30, p.x)), y: Math.max(30, Math.min(world - 30, p.y)) };
}
