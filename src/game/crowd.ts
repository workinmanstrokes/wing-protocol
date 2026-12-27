/**
 * Crowd helpers for big fights: a uniform grid that is rebuilt once per step
 * for cheap "who is near here" lookups, and a rotating cursor for pooled
 * slots so spawning a bullet or a pickup does not rescan the whole pool.
 */

export interface Placed {
  alive: boolean;
  x: number;
  y: number;
}

/**
 * Exact key for a grid cell. Unlike a hashed key, two different cells never
 * share a bucket (for cells within 1024 of the origin, far beyond the map).
 * Kept below 2^30 so V8 stores it as a small integer, which keeps Map lookups fast.
 */
export function cellKey(cx: number, cy: number): number {
  return (cx + 1024) * 2048 + (cy + 1024);
}

/**
 * Uniform grid rebuilt from scratch each step (cheap: one pass over the pool,
 * buckets are reused so nothing is allocated once warm). Queries check true
 * positions, so a bucket only narrows the search; it never decides a hit.
 */
export class CrowdGrid<T extends Placed> {
  readonly cell: number;
  private buckets = new Map<number, T[]>();
  private used: number[] = [];

  constructor(cell: number) {
    this.cell = cell;
  }

  clear() {
    for (let i = 0; i < this.used.length; i++) this.buckets.get(this.used[i]!)!.length = 0;
    this.used.length = 0;
  }

  insert(e: T) {
    const k = cellKey(Math.floor(e.x / this.cell), Math.floor(e.y / this.cell));
    let b = this.buckets.get(k);
    if (!b) {
      b = [];
      this.buckets.set(k, b);
    }
    if (b.length === 0) this.used.push(k);
    b.push(e);
  }

  rebuild(list: readonly T[]) {
    this.clear();
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      if (e.alive) this.insert(e);
    }
  }

  /** Bucket for one cell, or undefined when it is empty. */
  at(cx: number, cy: number): T[] | undefined {
    const b = this.buckets.get(cellKey(cx, cy));
    return b && b.length ? b : undefined;
  }

  /**
   * Visit every alive entry whose cell overlaps the square around (x, y) with
   * half-size `reach`. The callback still has to check the real distance.
   * Entries can be visited after they die mid-query, so callers re-check alive.
   */
  forEachNear(x: number, y: number, reach: number, fn: (e: T) => void) {
    const c = this.cell;
    const x0 = Math.floor((x - reach) / c);
    const x1 = Math.floor((x + reach) / c);
    const y0 = Math.floor((y - reach) / c);
    const y1 = Math.floor((y + reach) / c);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const b = this.buckets.get(cellKey(cx, cy));
        if (!b) continue;
        // index loop: fn may append (spawns) to this bucket; new entries are visited too, like a pool scan
        for (let i = 0; i < b.length; i++) {
          const e = b[i]!;
          if (e.alive) fn(e);
        }
      }
    }
  }

  /** Nearest alive entry (other than `exclude`) within `maxDist`, or null. */
  nearest(x: number, y: number, maxDist: number, exclude: T | null = null): T | null {
    let best: T | null = null;
    let bd = maxDist * maxDist;
    this.forEachNear(x, y, maxDist, (e) => {
      if (e === exclude) return;
      const d = (e.x - x) ** 2 + (e.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = e;
      }
    });
    return best;
  }
}

/**
 * Finds a free slot in a fixed pool, starting where the last search stopped.
 * A plain `find(!alive)` rescans the busy front of the pool on every spawn,
 * which gets slow exactly when the screen is full of shots.
 */
export class FreeSlots {
  private next = 0;

  take<T extends { alive: boolean }>(list: readonly T[]): T | undefined {
    const n = list.length;
    for (let i = 0; i < n; i++) {
      const idx = (this.next + i) % n;
      const e = list[idx]!;
      if (!e.alive) {
        this.next = (idx + 1) % n;
        return e;
      }
    }
    return undefined;
  }

  reset() {
    this.next = 0;
  }
}

/**
 * Grid for things that never move during a run (wrecks, pylons). Each item is
 * listed in every cell within `pad` of its edge, so one cell lookup returns
 * every item a body standing in that cell could touch, in the original order.
 */
export class StaticGrid<T extends { x: number; y: number; r: number }> {
  readonly cell: number;
  private cells = new Map<number, T[]>();
  private static readonly EMPTY: never[] = [];

  constructor(cell: number) {
    this.cell = cell;
  }

  build(list: readonly T[], pad: number) {
    this.cells.clear();
    const c = this.cell;
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      const reach = e.r + pad;
      const x0 = Math.floor((e.x - reach) / c);
      const x1 = Math.floor((e.x + reach) / c);
      const y0 = Math.floor((e.y - reach) / c);
      const y1 = Math.floor((e.y + reach) / c);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cy = y0; cy <= y1; cy++) {
          const k = cellKey(cx, cy);
          let b = this.cells.get(k);
          if (!b) {
            b = [];
            this.cells.set(k, b);
          }
          b.push(e);
        }
      }
    }
  }

  /** Items that may touch a body (radius up to `pad`) standing at (x, y). */
  near(x: number, y: number): readonly T[] {
    return (
      this.cells.get(cellKey(Math.floor(x / this.cell), Math.floor(y / this.cell))) ??
      StaticGrid.EMPTY
    );
  }
}
