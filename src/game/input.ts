import { orderForKey, orderForPadButton, type SquadOrder } from "./squad.ts";

export type Actions = {
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  skill: boolean;
  /** Dash pressed this step (tap on the aim side, Shift, pad LB/LT). */
  dash: boolean;
  pause: boolean;
  /** Squad order issued this step (button tap, 1/2/3, or pad X/Y/B), else null. */
  squad: SquadOrder | null;
  hasAim: boolean;
  /** true when aimX/aimY is a stick direction (else a pointer position in CSS px). */
  stickAim: boolean;
};

const GAME_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowLeft",
  "ArrowDown",
  "ArrowRight",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "KeyP",
  "Escape",
  "Digit1",
  "Digit2",
  "Digit3",
]);

/**
 * Radial dead zone + response curve. Output magnitude is rescaled so it starts
 * at 0 right outside the dead zone (no jump), then shaped by `curve` (>1 gives
 * finer control near the centre). `sat` is the deflection at which the output
 * reaches full strength, so the outer rim is a "full speed" band a thumb can
 * hit without stretching to the very edge.
 */
export function radial(x: number, y: number, dz = 0.18, curve = 1, sat = 1) {
  const m = Math.hypot(x, y);
  if (m < dz) return { x: 0, y: 0 };
  const lin = Math.min(1, (m - dz) / Math.max(1e-6, sat - dz));
  const scale = (curve === 1 ? lin : Math.pow(lin, curve)) / m;
  return { x: x * scale, y: y * scale };
}

/**
 * Movement stick: small dead zone, light curve, full speed from 85% of the
 * stick's reach. (Before: full speed only at the rim with a 1.35 curve, so a
 * half push gave ~40% speed and the mech felt sluggish under a thumb.)
 * Aim stick: direction only, so no curve.
 */
export const MOVE_DZ = 0.12;
export const MOVE_CURVE = 1.2;
export const MOVE_SAT = 0.85;
export const AIM_DZ = 0.2;

/**
 * Agent (injected-key) input contract, per VEX tester note: an agent must
 * refresh its keys roughly 5-10x/second. Injected keys older than this are
 * stale and are dropped, so a lagging or disconnected agent cannot leave
 * the mech flying into a wall — control falls back to the human's own
 * keyboard/touch/pad (auto-fire keeps running either way).
 */
export const AGENT_INPUT_STALE_MS = 1500;

export class GameInput {
  private keys = new Set<string>();
  private injected: Set<string> | null = null;
  private injectedAt = 0;
  pointer = { x: 0, y: 0, down: false, over: false };
  leftStick = { x: 0, y: 0 };
  rightStick = { x: 0, y: 0 };
  private padRight = { x: 0, y: 0 };
  skillTap = false;
  pauseTap = false;
  dashTap = false;
  /** Set by the squad buttons / number keys; consumed by the next sample(). */
  squadTap: SquadOrder | null = null;
  private padSquadPrev: boolean[] = [];
  private prevSkill = false;
  private prevPause = false;
  private prevDash = false;
  private attached: HTMLElement | null = null;
  private unbind: (() => void) | null = null;

  attach(el: HTMLElement) {
    this.detach();
    this.attached = el;
    const onDown = (e: KeyboardEvent) => {
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) {
        const order = orderForKey(e.code);
        if (order) this.squadTap = order;
      }
      this.keys.add(e.code);
    };
    const onUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };
    const clear = () => this.keys.clear();
    const onPointer = (e: PointerEvent) => {
      // CSS px in the canvas' own layout box (corrects for any CSS transform/zoom on a wrapper)
      const r = el.getBoundingClientRect();
      const sx = r.width > 0 ? el.clientWidth / r.width : 1;
      const sy = r.height > 0 ? el.clientHeight / r.height : 1;
      this.pointer.x = (e.clientX - r.left) * sx;
      this.pointer.y = (e.clientY - r.top) * sy;
      this.pointer.over = true;
      if (e.type === "pointerdown" && e.button === 0) this.pointer.down = true;
      if (e.type === "pointerup" || e.type === "pointercancel") this.pointer.down = false;
    };
    const onLeave = () => {
      this.pointer.over = false;
      this.pointer.down = false;
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clear();
    });
    el.addEventListener("pointerdown", onPointer);
    el.addEventListener("pointermove", onPointer);
    el.addEventListener("pointerup", onPointer);
    el.addEventListener("pointercancel", onPointer);
    el.addEventListener("pointerleave", onLeave);
    this.unbind = () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", clear);
      el.removeEventListener("pointerdown", onPointer);
      el.removeEventListener("pointermove", onPointer);
      el.removeEventListener("pointerup", onPointer);
      el.removeEventListener("pointercancel", onPointer);
      el.removeEventListener("pointerleave", onLeave);
    };
  }

  detach() {
    this.unbind?.();
    this.unbind = null;
    this.attached = null;
    this.keys.clear();
  }

  /**
   * Agent entry point: replace the agent's held keys. Call every
   * 100-200 ms (5-10 Hz) as a heartbeat, even when the keys are unchanged;
   * see AGENT_INPUT_STALE_MS. Digit1/2/3 issue squad orders on the press
   * edge, same as a human pressing 1/2/3. Pass [] to release everything.
   */
  setKeys(codes: string[], now: number = Date.now()) {
    const next = new Set(codes);
    for (const code of next) {
      if (!this.injected?.has(code)) {
        const order = orderForKey(code);
        if (order) this.squadTap = order;
      }
    }
    this.injected = next;
    this.injectedAt = now;
  }

  /** Drop agent input immediately (disconnect / hand back to the human). */
  clearAgentKeys() {
    this.injected = null;
    this.injectedAt = 0;
  }

  setLeftStick(x: number, y: number) {
    this.leftStick = radial(x, y, MOVE_DZ, MOVE_CURVE, MOVE_SAT);
  }

  setRightStick(x: number, y: number) {
    this.rightStick = radial(x, y, AIM_DZ);
  }

  sample(now: number = Date.now()): Actions {
    // Latency/disconnect fallback: stale agent keys are dropped, never
    // held forever; the human's own input takes over on the next sample.
    if (this.injected && now - this.injectedAt > AGENT_INPUT_STALE_MS) {
      this.clearAgentKeys();
    }
    const k = this.injected ?? this.keys;
    let mx = 0;
    let my = 0;
    if (k.has("KeyA") || k.has("ArrowLeft")) mx -= 1;
    if (k.has("KeyD") || k.has("ArrowRight")) mx += 1;
    if (k.has("KeyW") || k.has("ArrowUp")) my -= 1;
    if (k.has("KeyS") || k.has("ArrowDown")) my += 1;
    mx += this.leftStick.x;
    my += this.leftStick.y;

    let padDash = false;
    this.padRight.x = 0;
    this.padRight.y = 0;
    const pads = typeof navigator !== "undefined" ? navigator.getGamepads?.() : [];
    if (pads) {
      for (const p of pads) {
        if (!p || p.mapping !== "standard") continue;
        const ls = radial(p.axes[0] ?? 0, p.axes[1] ?? 0, MOVE_DZ, MOVE_CURVE, MOVE_SAT);
        const rs = radial(p.axes[2] ?? 0, p.axes[3] ?? 0, AIM_DZ);
        mx += ls.x;
        my += ls.y;
        // per-sample (not accumulated) so the pad stick never drifts
        this.padRight.x += rs.x;
        this.padRight.y += rs.y;
        if (p.buttons[0]?.pressed || p.buttons[7]?.pressed) this.skillTap = true;
        if (p.buttons[9]?.pressed) this.pauseTap = true;
        if (p.buttons[4]?.pressed || p.buttons[6]?.pressed) padDash = true;
        for (const bi of [1, 2, 3]) {
          const down = !!p.buttons[bi]?.pressed;
          const order = orderForPadButton(bi);
          if (down && !this.padSquadPrev[bi] && order) this.squadTap = order;
          this.padSquadPrev[bi] = down;
        }
      }
    }

    const m = Math.hypot(mx, my);
    if (m > 1) {
      mx /= m;
      my /= m;
    }

    const skillHeld = k.has("Space");
    const dashHeld = padDash || k.has("ShiftLeft") || k.has("ShiftRight");
    const dash = this.dashTap || (dashHeld && !this.prevDash);
    this.prevDash = dashHeld;
    this.dashTap = false;
    const pauseHeld = k.has("Escape") || k.has("KeyP");
    const skill = (!this.prevSkill && (skillHeld || this.skillTap)) || false;
    const pause = (!this.prevPause && (pauseHeld || this.pauseTap)) || false;
    this.prevSkill = skillHeld || this.skillTap;
    this.prevPause = pauseHeld || this.pauseTap;
    this.skillTap = false;
    this.pauseTap = false;
    const squad = this.squadTap;
    this.squadTap = null;

    const rsx = this.rightStick.x + this.padRight.x;
    const rsy = this.rightStick.y + this.padRight.y;
    const hasStickAim = Math.hypot(rsx, rsy) > 0.02;
    return {
      moveX: mx,
      moveY: my,
      aimX: hasStickAim ? rsx : this.pointer.x,
      aimY: hasStickAim ? rsy : this.pointer.y,
      hasAim: hasStickAim || this.pointer.over,
      stickAim: hasStickAim,
      skill,
      dash,
      pause,
      squad,
    };
  }
}
