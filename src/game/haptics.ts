/** Short vibration cues for phones. Silent where the browser has no vibration support. */
const KEY = "wing-protocol-haptics";

const PATTERNS = {
  skill: [12],
  dash: [10],
  level: [18],
  hurt: [35],
  overdrive: [14, 30, 14],
  bossDown: [40, 40, 90],
  death: [80, 60, 160],
} as const;

export type HapticCue = keyof typeof PATTERNS;

export function hapticsSupported(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

export function getHaptics(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHaptics(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* storage blocked */
  }
}

export function buzz(cue: HapticCue) {
  if (!hapticsSupported() || !getHaptics()) return;
  try {
    navigator.vibrate([...PATTERNS[cue]]);
  } catch {
    /* blocked until the first tap */
  }
}
