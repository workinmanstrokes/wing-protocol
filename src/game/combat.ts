import { EVOLUTIONS, MECH_MAP, PERKS, WORLD, xpForLevel, rollGear } from "./data";
import { CAMP, stepCamp } from "./anti-camp";
import { OVERDRIVE, overdriveNeed } from "./overdrive";
import { DASH, GRAZE_CHARGE, dashAngle, isGraze } from "./dash";
import { entryPoint, inView as seenIn, viewZoom, type View } from "./view";
import { buzz } from "./haptics";
import { GameAudio } from "./audio";
import { GameInput } from "./input";
import { AUTO_TURN_RATE, THUMB_ASSIST, angleDiff, applyAimAssist, getAimAssistPref, pickAutoTarget, smoothAim } from "./aim";
import { leadTime, muzzleSpeed, segmentHitsCircle } from "./shots";
import { CrowdGrid, FreeSlots, StaticGrid } from "./crowd";
import { drawEnemyTop, drawMechTop, drawObstacle, drawPickup } from "./sprites";
import { MECH_BOOSTERS, enemyRim } from "./mecha";
import {
  ABILITY,
  aegisBlocks,
  distToSegment,
  fireIntervalMul,
  inWake,
  incomingDamageMul,
  moveMul,
  weaponDamageMul,
} from "./abilities";
import { mechArtVersion } from "./mech-art";
import { drawDecals } from "./ground";
import { PACE_EVENTS, paceMultiplier, sectorLayout, type ObstacleKind } from "./levels";
import { bossBarRect, clampThreatMark, minimapCenter, pointInRect, readoutBand } from "./hud-layout";
import {
  aliveCap,
  baseSpawnInterval,
  randomEliteChance,
  sectorHullMul,
  sectorIncomingMul,
  packSize,
  swarmExtras,
  trashKind,
  TRASH_STATS,
} from "./sector-balance";
import type { GearItem, HudState, MechId, PerkId, RunResult } from "./types";
import type { SaveData } from "./types";
import { SLOTS, applyGear } from "./meta/gear";
import { BASE_CONFIG, type BossKind, type RunConfig } from "./meta/modes";
import {
  SQUAD,
  SQUAD_ORDERS,
  WINGMEN,
  nearestTarget,
  pickFocusTarget,
  slotFor,
  wingmanShotDamage,
  type SquadOrder,
} from "./squad";

import {
  BloomLayer, FpsGovernor, PROFILES, cachedSprite, drawSprite, drawSpriteFast, floorTile, getQualityPref, glowSprite,
  setQualityPref, shadowSprite, softSprite, vignette, withAlpha,
  type Quality, type QualityPref,
} from "./render";

const STEP = 1 / 60;

/** One cached ring per rim colour. Drawn with drawImage instead of a fresh arc per enemy. */
function rimDisc(color: string) {
  return cachedSprite(`rimdisc:${color}`, 64, (ctx) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();
  });
}

/** Explosions take the colour of what blew up, so a busy screen still says what died. */
function enemyBlast(kind: string): string {
  switch (kind) {
    case "swarm": return "#ff6ab8";
    case "walker": return "#b8ff5a";
    case "sniper": return "#b07aff";
    case "shielder": return "#6ac8ff";
    default: return "#ff8a3c";
  }
}

function eyePip(color: string) {
  return cachedSprite(`eyepip:${color}`, 16, (ctx) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, 6, 0, Math.PI * 2);
    ctx.fill();
  });
}
const MAX_ENEMY = 360;
const MAX_BULLET = 720;
const MAX_PICK = 420;
const MAX_FX = 900;
const MAX_FLOAT = 64;
const MAX_RING = 48;
const COMBO_WINDOW = 2.4;
/** Seconds the last moment plays (blast or lift-off) before the results screen. */
const OUTRO_TIME = 1.25;
/** Canvas text matches the HUD type. */
const FONT = '"Rajdhani", "Segoe UI", system-ui, sans-serif';
const BOSS_NAMES: Record<string, string> = { titan: "Titan", ace: "Ace", warden: "Core Warden" };
const TITAN_TELEGRAPH = 0.9;
const ACE_DASH_TIME = 0.38;
const CELL = 96;
/** Seconds of full-damage budget in one boss: the shortest fight a strong build normally gets. */
const BOSS_MIN_FIGHT = 13;
/** Art drawn larger than the hitbox, to make up for the wider camera. Shots stay forgiving to dodge. */
const MOB_ART = 1.28;
const MECH_ART = 1.22;

type Bullet = {
  alive: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  dmg: number;
  life: number;
  pierce: number;
  friendly: boolean;
  homing: number;
  explode: number;
  color: string;
  crit: boolean;
  chain: number;
  /** Tether blades: seconds of life left at which the shot turns back to the mech. */
  ret: number;
  /**
   * Set for one step when the player's main gun fires: the first hit test sweeps
   * from the gun (ox, oy) instead of the muzzle, so an enemy hugging the mech is
   * not skipped by rounds that spawn past it. Cleared on the round's first update.
   */
  launch: boolean;
  /** Already paid out as a near miss. */
  grazed: boolean;
  ox: number;
  oy: number;
};

type Mob = {
  alive: boolean;
  kind: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  hp: number;
  maxHp: number;
  speed: number;
  baseSpeed: number;
  dmg: number;
  xp: number;
  fireCd: number;
  flash: number;
  boss: boolean;
  touchCd: number;
  special: number;
  telegraph: number;
  dashT: number;
  dashDX: number;
  dashDY: number;
  elite: string;
  phase: number;
  shieldHp: number;
  shieldMax: number;
  aimX: number;
  aimY: number;
  venom: number;
  venomDps: number;
  venomAcc: number;
  /** Knockback velocity, decays fast. */
  kx: number;
  ky: number;
  /** Shots fired: odd ones lead the player. */
  volley: number;
  /** Boss only: damage it will take at full value right now. Refills over time. */
  armor: number;
};

type ZoneKind = "net" | "mine" | "ribbon" | "scorch";
type Zone = {
  alive: boolean;
  kind: ZoneKind;
  x: number;
  y: number;
  x2: number;
  y2: number;
  r: number;
  t: number;
  tick: number;
  dmg: number;
  color: string;
  arm: number;
};

type Hazard = { alive: boolean; x: number; y: number; r: number; t: number; max: number; dmg: number; color: string };
type Uplink = { active: boolean; x: number; y: number; r: number; progress: number; need: number; timeLeft: number };

export const SECTORS = [
  { name: "SECTOR 1 · OUTER YARD", floor: "#14151a", grid: "94,200,232", hazard: 0, gradeTint: "rgba(70,140,170,0.18)",
    tex: { base: "#1f2a33", panel: "#425868", line: "#10161b", accent: "#5ec8e8", seed: 11 } },
  { name: "SECTOR 2 · ION STORM", floor: "#141822", grid: "143,208,255", hazard: 2.0, gradeTint: "rgba(90,120,220,0.22)",
    tex: { base: "#1d2142", panel: "#3d4680", line: "#0d1022", accent: "#9ab4ff", seed: 23 } },
  { name: "SECTOR 3 · REACTOR CORE", floor: "#1c1414", grid: "232,120,90", hazard: 1.5, gradeTint: "rgba(220,90,50,0.12)",
    tex: { base: "#211c26", panel: "#4b3c4a", line: "#0f0b12", accent: "#ff7a4a", seed: 37 } },
] as const;
const SECTOR_LEN = 100;
/** Tight raster boxes per enemy sprite: smaller boxes = less overdraw on phones. */
const MOB_BOX: Record<string, number> = {
  swarm: 22, drone: 32, walker: 48, charger: 52, sniper: 66, shielder: 48, crawler: 64, titan: 84, ace: 66, warden: 84,
};
const BOSS_TIMES = [88, 188, 270];
const UPLINK_TIMES = [40, 140, 228];
const ELITE_MODS = ["swift", "armored", "volatile", "regen", "splitter"] as const;

type Pick = {
  alive: boolean;
  kind: "xp" | "hp" | "key" | "credit" | "chest";
  x: number;
  y: number;
  r: number;
  value: number;
  floor?: "epic" | "legendary";
};

type Fx = {
  alive: boolean;
  kind: number; // 0 spark, 1 ember, 2 smoke, 3 debris, 4 dash afterimage
  rot: number;
  vr: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
};

type Ring = {
  alive: boolean;
  x: number;
  y: number;
  r: number;
  maxR: number;
  life: number;
  max: number;
  color: string;
  width: number;
};

type Float = {
  alive: boolean;
  x: number;
  y: number;
  vy: number;
  life: number;
  max: number;
  text: string;
  color: string;
  crit: boolean;
};

type Wreck = { x: number; y: number; r: number; seed: number; kind: ObstacleKind };
type Wing = {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  /** Facing (radians); eased toward the current shot or travel direction. */
  ang: number;
  prevAng: number;
  fireCd: number;
  target: Mob | null;
  /** Muzzle flash timer. */
  flash: number;
};

export type CombatHooks = {
  onHud: (h: HudState) => void;
  onLevelUp: (choices: PerkId[], owned: Partial<Record<PerkId, number>>) => void;
  onOver: (r: RunResult) => void;
  onQuality?: (q: Quality) => void;
};

/**
 * Render interpolation for a fixed-size pool. The sim runs at a fixed 60 Hz
 * step; drawing at the blend between the last two steps removes the
 * judder you get when the display (120 Hz on an S25, or uneven rAF) and the
 * sim step don't line up.
 */
class Interp {
  private o: Float32Array;
  private r: Float32Array;
  private a: Uint8Array;
  private m: Uint8Array;
  constructor(n: number) {
    this.o = new Float32Array(n * 2);
    this.r = new Float32Array(n * 2);
    this.a = new Uint8Array(n);
    this.m = new Uint8Array(n);
  }
  snap(list: { alive: boolean; x: number; y: number }[]) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      this.o[i * 2] = e.x;
      this.o[i * 2 + 1] = e.y;
      this.a[i] = e.alive ? 1 : 0;
    }
  }
  apply(list: { alive: boolean; x: number; y: number }[], t: number) {
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      // only blend things that existed at the start of the step (no streak from a recycled slot)
      if (!e.alive || !this.a[i]) {
        this.m[i] = 0;
        continue;
      }
      const ox = this.o[i * 2]!;
      const oy = this.o[i * 2 + 1]!;
      const dx = e.x - ox;
      const dy = e.y - oy;
      if (dx * dx + dy * dy > 160 * 160) {
        this.m[i] = 0; // teleport / wrap: don't smear
        continue;
      }
      this.m[i] = 1;
      this.r[i * 2] = e.x;
      this.r[i * 2 + 1] = e.y;
      e.x = ox + dx * t;
      e.y = oy + dy * t;
    }
  }
  restore(list: { alive: boolean; x: number; y: number }[]) {
    for (let i = 0; i < list.length; i++) {
      if (!this.m[i]) continue;
      list[i]!.x = this.r[i * 2]!;
      list[i]!.y = this.r[i * 2 + 1]!;
    }
  }
}

function pool<T>(n: number, make: () => T): T[] {
  return Array.from({ length: n }, make);
}


export class Combat {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private input: GameInput;
  private audio: GameAudio;
  private hooks: CombatHooks;
  private mechId: MechId;
  private gear: GearItem[];
  private raf = 0;
  private acc = 0;
  private last = 0;
  private running = true;
  private paused = false;
  private leveling = false;
  private over = false;
  private time = 0;
  private kills = 0;
  private bosses = 0;
  private xp = 0;
  private level = 1;
  private perks: Record<string, number> = {};
  private loot: GearItem[] = [];
  private creditsGot = 0;
  private keysGot = 0;
  private hitstop = 0;
  private trauma = 0;
  private invuln = 0;
  private shield = 0;
  private coils = 0;
  private fireCd = 0;
  private skillCd = 0;
  private skillMax = 9;
  private px = WORLD / 2;
  private py = WORLD / 2;
  private pvx = 0;
  private pvy = 0;
  private aim = 0;
  /** Angle bullets actually leave at this step (aim + light assist). The reticle shows this. */
  private fireAim = 0;
  private aimManual = false;
  private aimHold = 0;
  /** Auto aim lock (aim assist "auto"), or null while aiming manually / nothing in range. */
  private autoTarget: Mob | null = null;
  private lastYaw = 0;
  private hp = 100;
  private maxHp = 100;
  private base: {
    hp: number;
    speed: number;
    fire: number;
    dmg: number;
    range: number;
    magnet: number;
    skillHaste: number;
    crit: number;
  } | null = null;
  private camX = WORLD / 2;
  private camY = WORLD / 2;
  /** Camera scale and the world box it shows (see view.ts). */
  private zoom = 1;
  private view: View = { cx: WORLD / 2, cy: WORLD / 2, hw: 400, hh: 400 };
  /** Hostiles on screen this step: the only ones guns and wingmen may pick. */
  private seen: Mob[] = [];
  private dashT = 0;
  private dashCd = 0;
  private dashA = 0;
  private grazes = 0;
  private scorch: { x: number; y: number; r: number; a: number }[] = [];
  private scorchIdx = 0;
  private camVX = 0;
  private camVY = 0;
  /** Camera of the last drawn frame (interpolated, no shake): what the player sees under the cursor. */
  private viewCamX = WORLD / 2;
  private viewCamY = WORLD / 2;
  // previous-step state for render interpolation
  private prevPx = WORLD / 2;
  private prevPy = WORLD / 2;
  private prevCamX = WORLD / 2;
  private prevCamY = WORLD / 2;
  private prevAim = 0;
  private prevFireAim = 0;
  private iMobs = new Interp(MAX_ENEMY);
  private iBullets = new Interp(MAX_BULLET);
  private iPicks = new Interp(MAX_PICK);
  private gatSide = 1;
  private hudT = 0;
  private spawnAcc = 0;
  private paceIdx = 0;
  private surgeT = 0;
  private aliveTrash = 0;
  private aliveElites = 0;
  private kiteBufferReady = true;
  private kiteBufferT = 0;
  private kiteFast = false;
  private stormCoil = 0;
  private stormCoilMax = 0;
  private hitSfxT = 0;
  /** Enemies sorted into CELL-sized squares, rebuilt each step (see crowd.ts). */
  private grid = new CrowdGrid<Mob>(CELL);
  /** True while the grid matches enemy positions (inside updateBullets), so area hits can use it. */
  private gridLive = false;
  private maxMobR = 0;
  private bulletSlots = new FreeSlots();
  private pickSlots = new FreeSlots();
  /** Wrecks and pylons never move in a sector: index them once, look up one cell per enemy. */
  private wreckGrid = new StaticGrid<Wreck>(CELL);
  private sparkQueue: Fx[] = [];
  private sparkGroups = new Map<string, Fx[]>();
  private sparkKeys: string[] = [];
  private nextBossAt = 48;
  private reduced = false;
  private wrecks: Wreck[] = [];
  private bullets = pool(MAX_BULLET, () => ({
    alive: false, x: 0, y: 0, vx: 0, vy: 0, r: 4, dmg: 1, life: 1, pierce: 0,
    friendly: true, homing: 0, explode: 0, color: "#9fd", crit: false, chain: 0, ret: 0,
    launch: false, ox: 0, oy: 0, grazed: false,
  }));
  private mobs = pool(MAX_ENEMY, () => ({
    alive: false, kind: "drone", x: 0, y: 0, vx: 0, vy: 0, r: 14, hp: 1, maxHp: 1,
    speed: 40, baseSpeed: 40, dmg: 8, xp: 1, fireCd: 0, flash: 0, boss: false, touchCd: 0,
    special: 0, telegraph: 0, dashT: 0, dashDX: 0, dashDY: 0,
    elite: "", phase: 0, shieldHp: 0, shieldMax: 0, aimX: 0, aimY: 0,
    venom: 0, venomDps: 0, venomAcc: 0, kx: 0, ky: 0, volley: 0, armor: 0,
  }));
  private picks: Pick[] = pool(MAX_PICK, () => ({
    alive: false,
    kind: "xp",
    x: 0,
    y: 0,
    r: 10,
    value: 1,
  }));
  private fx = pool(MAX_FX, () => ({
    alive: false, kind: 0, rot: 0, vr: 0, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 2, color: "#fff",
  }));
  private fxCursor = 0;
  private qualityPref: QualityPref = "auto";
  private quality: Quality = "high";
  private gov = new FpsGovernor(() => this.setQuality("low", true));
  private bloom: BloomLayer | null = null;
  private flashT = 0;
  private flashColor = "#ffffff";
  private hurtT = 0;
  private floorPat: (CanvasPattern | null)[] = [null, null, null];
  /** Auto-pause when the app is backgrounded (phone home button, tab switch). */
  private onVisibility = () => {
    if (document.hidden && !this.over && !this.leveling) this.pause(true);
    this.last = performance.now();
  };
  private onQuality = (e: Event) => {
    const v = (e as CustomEvent<QualityPref>).detail;
    this.qualityPref = v;
    try {
      sessionStorage.removeItem("wp-auto-low");
    } catch {
      /* ignore */
    }
    this.setQuality(v === "low" ? "low" : "high", false);
  };
  private rings = pool(MAX_RING, () => ({
    alive: false, x: 0, y: 0, r: 0, maxR: 40, life: 0, max: 1, color: "#fff", width: 3,
  }));
  private floats = pool(MAX_FLOAT, () => ({
    alive: false, x: 0, y: 0, vy: -30, life: 0, max: 1, text: "", color: "#fff", crit: false,
  }));
  private comboCount = 0;
  private comboTimer = 0;
  private overdriveT = 0;
  private odCharge = 0;
  private camp = { x: WORLD / 2, y: WORLD / 2, t: 0 };
  private campWarned = false;
  private waveIdx = 0;
  private held = false;
  private outroT = 0;
  private result: RunResult | null = null;
  private killBurst = 0;
  private announceText = "";
  private announceT = 0;
  private momentumT = 0;
  private staticT = 0;
  private sector = 0;
  private hazardT = 4;
  private hazards: Hazard[] = pool(40, () => ({ alive: false, x: 0, y: 0, r: 60, t: 0, max: 1, dmg: 10, color: "#8fd0ff" }));
  private uplink: Uplink = { active: false, x: 0, y: 0, r: 90, progress: 0, need: 6, timeLeft: 0 };
  private uplinkIdx = 0;
  private uplinksWon = 0;
  private bossIdx = 0;
  private evo = new Set<string>();
  private cfg: RunConfig = BASE_CONFIG;
  private bossKills = 0;
  private bossQueue = 0;
  private bossWait = 0;
  private lure = { t: 0, x: 0, y: 0, r: 0 };
  private moltenT = 0;
  private moltenTick = 0;
  private decoys: { x: number; y: number; t: number; cd: number }[] = [];
  private tempoT = 0;
  private bulwarkT = 0;
  private bulwarkReady = true;
  private braceT = 0;
  private rootT = 0;
  private wardT = 0;
  private sinceHit = 99;
  /** Last frame had a crowded view. Cuts sparks, bloom and rim overdraw. */
  private crowd = false;
  private capHits = 0;
  private aegisT = 0;
  private aegisAng = 0;
  private squadOrder: SquadOrder = "focus";
  /** Set once the player has issued an order this run (stops the HUD hint). */
  private squadUsed = false;
  private squadIntro = false;
  private squadFlashT = 0;
  private focusTarget: Mob | null = null;
  private wings: Wing[] = [];
  /** Interpolation factor of the frame being drawn (0..1 between sim steps). */
  private renderT = 1;
  private zones: Zone[] = pool(24, () => ({
    alive: false, kind: "net", x: 0, y: 0, x2: 0, y2: 0, r: 40, t: 0, tick: 0, dmg: 0, color: "#fff", arm: 0,
  }));

  constructor(
    canvas: HTMLCanvasElement,
    input: GameInput,
    audio: GameAudio,
    save: SaveData,
    hooks: CombatHooks,
    cfg: RunConfig = BASE_CONFIG,
  ) {
    this.cfg = cfg;
    this.sector = cfg.sector;
    this.bossWait = cfg.bossDelay;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d")!;
    this.input = input;
    this.audio = audio;
    this.hooks = hooks;
    this.mechId = (import.meta.env.DEV && (window as { __forceMech?: MechId }).__forceMech) || save.selected;
    const inv = save.inventory;
    this.gear = SLOTS
      .map((s) => inv.find((g) => g.id === save.equipped[s]))
      .filter((g): g is GearItem => !!g);
    this.reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.qualityPref = getQualityPref();
    let autoLow = false;
    try {
      autoLow = sessionStorage.getItem("wp-auto-low") === "1";
    } catch {
      /* ignore */
    }
    this.quality = this.qualityPref === "low" || (this.qualityPref === "auto" && autoLow) ? "low" : "high";
    this.bloom = new BloomLayer();
    window.addEventListener("wp-quality", this.onQuality);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.base = this.computeBase();
    this.maxHp = this.base.hp;
    this.hp = Math.max(1, this.maxHp * Math.min(1, cfg.startHpFrac));
    this.stormCoilMax = this.mechId === "storm" ? ABILITY.storm.coil : 0;
    this.stormCoil = this.stormCoilMax;
    this.skillMax = MECH_MAP[this.mechId].skill.cooldown / this.base.skillHaste;
    this.skillCd = 0;
    this.seedWrecks();
    this.resize();
    this.camX = this.px;
    this.camY = this.py;
    this.viewCamX = this.prevCamX = this.camX;
    this.viewCamY = this.prevCamY = this.camY;
    this.updateView();
    this.prevPx = this.px;
    this.prevPy = this.py;
    for (let i = 0; i < WINGMEN; i++) {
      const s0 = slotFor(this.squadOrder, i, WINGMEN, this.px, this.py, this.aim, 0);
      this.wings.push({ x: s0.x, y: s0.y, prevX: s0.x, prevY: s0.y, ang: this.aim, prevAng: this.aim, fireCd: 0.4 + i * 0.13, target: null, flash: 0 });
    }
    this.bindProbe();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    window.addEventListener("resize", this.resize);
    this.pushHud();
  }

  private computeBase() {
    const m = MECH_MAP[this.mechId];
    // gear (and mode buffs, applied like one more part) — same math the Hangar shows
    const geared = applyGear(
      { hp: m.stats.hp, speed: m.stats.speed, fire: m.stats.fireRate, dmg: m.stats.damage, range: m.stats.range, magnet: 88, skillHaste: 1, crit: 0.06 },
      [...this.gear, { mods: this.cfg.playerMods, level: 1 }],
    );
    let { hp, speed, fire, dmg, range, magnet, skillHaste, crit } = geared;
    const pk = this.perks;
    fire *= 1 + 0.18 * (pk.overclock ?? 0);
    dmg *= 1 + 0.22 * (pk.apcore ?? 0);
    speed *= 1 + 0.14 * (pk.afterburner ?? 0);
    hp *= 1 + 0.28 * (pk.plating ?? 0);
    magnet *= 1 + 0.4 * (pk.magnet ?? 0);
    range *= 1 + 0.2 * (pk.range ?? 0);
    skillHaste *= 1 + 0.16 * (pk.haste ?? 0);
    crit += 0.12 * (pk.crit ?? 0);
    return { hp, speed, fire, dmg, range, magnet, skillHaste, crit };
  }

  private seedWrecks() {
    this.wrecks = sectorLayout(this.sector, this.px, this.py, WORLD);
    // pad covers the biggest hull (40) plus the push from an earlier wreck in the same step
    this.wreckGrid.build(this.wrecks, 128);
  }

  /** Scripted pacing beats (see levels.ts): guaranteed elites and swarm surges. */
  private runPaceEvents() {
    while (this.paceIdx < PACE_EVENTS.length && this.time >= PACE_EVENTS[this.paceIdx]!.t) {
      const e = PACE_EVENTS[this.paceIdx]!;
      this.paceIdx += 1;
      if (this.time - e.t > 3) continue; // skipped over (debug skipTo): don't burst-spawn
      if (e.kind === "elite") {
        const kind = this.sector === 0 ? "walker" : this.sector === 1 ? "sniper" : "crawler";
        // Never add a body past the cap. A full sector 1 field promotes a hull instead.
        let m = this.spawnMob(false, kind);
        if (!m) m = this.mobs.find((x) => x.alive && !x.boss && !x.elite && x.kind !== "swarm");
        if (m && (this.sector > 0 || this.aliveElites < 1)) {
          this.makeElite(m, ELITE_MODS[this.paceIdx % ELITE_MODS.length]!);
          this.announce("ELITE SIGNAL", 1.6);
        }
      } else {
        this.surgeT = e.dur ?? 8;
        this.announce(this.time > 280 ? "FINAL STAND · HOLD OUT" : "SWARM SURGE", 2);
        this.audio.alert();
        const n = 10 + this.sector * 4;
        const a0 = Math.random() * Math.PI * 2;
        for (let i = 0; i < n; i++) {
          this.spawnMob(false, "swarm", entryPoint(this.view, a0 + (i / n) * Math.PI * 2, 50, WORLD), true);
        }
      }
    }
  }

  /** 0..1 difficulty ramp for this run (sorties: elapsed / 300s). */
  private progress(): number {
    const i0 = this.cfg.intensity0;
    return Math.min(1, i0 + (this.time / this.cfg.duration) * (1 - i0) * (this.cfg.scripted ? 1 : 0.7));
  }

  /** Vault-mech skill effects that persist over time. */
  private updateSkills(dt: number) {
    const stats = this.base!;
    if (this.lure.t > 0) {
      this.lure.t -= dt;
      for (const m of this.mobs) {
        if (!m.alive || m.boss) continue;
        const dx = this.lure.x - m.x;
        const dy = this.lure.y - m.y;
        const d = Math.hypot(dx, dy);
        const reach = this.lure.r || ABILITY.moth.lureR;
        if (d < reach && d > 6) {
          m.x += (dx / d) * 130 * dt;
          m.y += (dy / d) * 130 * dt;
        }
      }
      if (this.lure.t <= 0) {
        const burst = ABILITY.moth.lureBurst;
        this.hurtCircle(this.lure.x, this.lure.y, burst, stats.dmg * ABILITY.moth.lureDmg, false);
        this.spawnRing(this.lure.x, this.lure.y, burst * 0.7, 0.22, "#ffb347", 2);
        this.audio.slam();
      }
    }
    if (this.moltenT > 0) {
      this.moltenT -= dt;
      this.moltenTick -= dt;
      if (this.moltenTick <= 0) {
        this.moltenTick = ABILITY.kiln.scorchTick;
        this.hurtCircle(this.px, this.py, ABILITY.kiln.scorchR, stats.dmg * ABILITY.kiln.scorchDmg, false);
        this.spawnRing(this.px, this.py, ABILITY.kiln.scorchR * 0.55, 0.16, "#ff7a2a", 1.5);
      }
    }
    for (const d of this.decoys) {
      if (d.t <= 0) continue;
      d.t -= dt;
      d.cd -= dt;
      if (d.cd > 0) continue;
      d.cd = 0.32;
      let best: Mob | null = null;
      let bd = 380 * 380;
      for (const m of this.mobs) {
        if (!m.alive) continue;
        const q = (m.x - d.x) ** 2 + (m.y - d.y) ** 2;
        if (q < bd) { bd = q; best = m; }
      }
      if (!best) continue;
      const a = Math.atan2(best.y - d.y, best.x - d.x);
      const b = this.bulletSlots.take(this.bullets);
      if (!b) continue;
      b.alive = true; b.x = d.x; b.y = d.y; b.vx = Math.cos(a) * 640; b.vy = Math.sin(a) * 640;
      b.r = 4; b.dmg = stats.dmg * 0.5; b.life = 0.6; b.pierce = 0; b.friendly = true; b.homing = 0;
      b.explode = 0; b.color = "#ff8ab0"; b.crit = false; b.chain = 0; b.ret = 0;
    }
  }

  /** Authored waves for runs without the sortie timeline (First Sortie). */
  private runWaves() {
    const waves = this.cfg.waves;
    if (!waves) return;
    while (this.waveIdx < waves.length && this.time >= waves[this.waveIdx]!.t) {
      const w = waves[this.waveIdx]!;
      this.waveIdx += 1;
      if (this.time - w.t > 3) continue; // skipped over (debug skipTo)
      const a0 = Math.random() * Math.PI * 2;
      for (let i = 0; i < w.n; i++) {
        let x: number;
        let y: number;
        if (w.form === "ring") {
          const a = a0 + (i / w.n) * Math.PI * 2;
          ({ x, y } = entryPoint(this.view, a, 50, WORLD));
        } else {
          const side = (i - (w.n - 1) / 2) * 62;
          const e = entryPoint(this.view, a0, 60, WORLD);
          x = e.x - Math.sin(a0) * side;
          y = e.y + Math.cos(a0) * side;
        }
        const m = this.spawnMob(false, w.kind, { x, y }, true);
        if (m && w.elite) this.makeElite(m, w.elite);
      }
      if (w.say) {
        this.announce(w.say, 1.8);
        this.audio.alert();
      }
    }
  }

  /** Artillery ranges anyone who parks. Holding an uplink is a reason to stay, so it is exempt. */
  private updateCamp(dt: number) {
    const u = this.uplink;
    const holding = u.active && Math.hypot(this.px - u.x, this.py - u.y) < u.r + 20;
    if (!stepCamp(this.camp, this.px, this.py, dt, holding || this.time < 4)) return;
    this.spawnHazard(this.px, this.py, CAMP.blast, CAMP.delay, CAMP.dmg * this.cfg.enemyDmg, "#ff7a4a");
    if (!this.campWarned) {
      this.campWarned = true;
      this.announce("ARTILLERY LOCK · MOVE", 1.8);
      this.audio.alert();
    }
  }

  private makeElite(m: Mob, mod: string) {
    if (!m.elite) this.aliveElites += 1;
    m.elite = mod;
    m.hp *= 3.2; m.r *= 1.25; m.xp *= 5; m.dmg *= 1.25;
    if (mod === "swift") { m.speed *= 1.6; m.baseSpeed = m.speed; }
    m.maxHp = m.hp;
  }

  private rebuildBuckets() {
    this.grid.rebuild(this.mobs);
    let r = 0;
    for (const m of this.mobs) if (m.alive && m.r > r) r = m.r;
    this.maxMobR = r;
  }

  private resize = () => {
    const dpr = Math.min(PROFILES[this.quality].dprCap, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.bloom?.resize(w, h);
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.updateView();
  };

  private updateView() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.zoom = viewZoom(w, h);
    this.view.cx = this.camX;
    this.view.cy = this.camY;
    this.view.hw = w / 2 / this.zoom;
    this.view.hh = h / 2 / this.zoom;
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("wp-quality", this.onQuality);
    document.removeEventListener("visibilitychange", this.onVisibility);
    if (window.__controlsTest) delete window.__controlsTest;
  }

  private setQuality(q: Quality, auto: boolean) {
    if (q === this.quality) return;
    this.quality = q;
    this.resize();
    this.gov.resetGrace(3);
    if (auto) {
      try {
        sessionStorage.setItem("wp-auto-low", "1");
      } catch {
        /* ignore */
      }
      this.announce("GRAPHICS · LOW (AUTO)", 1.6);
      this.hooks.onQuality?.(q);
    }
  }

  get currentQuality() {
    return this.quality;
  }

  /** Freeze the fight without the pause menu (first-run briefing). */
  hold(v: boolean) {
    this.held = v;
  }

  pause(v: boolean) {
    if (this.over) return;
    this.paused = v;
    this.pushHud();
  }

  choosePerk(id: PerkId) {
    this.perks[id] = (this.perks[id] ?? 0) + 1;
    if (id === "plating") {
      const b = this.computeBase();
      const heal = b.hp * 0.15;
      this.maxHp = b.hp;
      this.hp = Math.min(this.maxHp, this.hp + heal);
    }
    this.base = this.computeBase();
    this.maxHp = this.base.hp;
    this.hp = Math.min(this.hp, this.maxHp);
    this.skillMax = MECH_MAP[this.mechId].skill.cooldown / this.base.skillHaste;
    for (const e of EVOLUTIONS) {
      if (this.evo.has(e.id)) continue;
      if (Object.entries(e.need).every(([k, v]) => (this.perks[k] ?? 0) >= v)) {
        this.evo.add(e.id);
        this.announce(`EVOLVED · ${e.name.toUpperCase()}`, 2.6);
        this.spawnRing(this.px, this.py, 160, 0.7, "#ffd166", 5);
        this.screenFlash("#ffd166", 0.3);
        this.audio.overdrive();
      }
    }
    this.leveling = false;
    this.checkLevel();
    this.pushHud();
  }

  private bindProbe() {
    window.__controlsTest = {
      getYaw: () => this.lastYaw,
      getSpeed: () => Math.hypot(this.pvx, this.pvy),
      camera: () => ({ x: this.viewCamX, y: this.viewCamY }),
      aim: () => ({
        aim: this.aim,
        fire: this.fireAim,
        manual: this.aimManual,
        screen: { x: this.canvas.clientWidth / 2 + (this.px - this.viewCamX) * this.zoom, y: this.canvas.clientHeight / 2 + (this.py - this.viewCamY) * this.zoom },
      }),
      setKeys: (codes: string[]) => this.input.setKeys(codes),
      state: () => ({
        time: this.time, hp: this.hp, kills: this.kills, level: this.level, sector: this.sector,
        mobs: this.mobs.filter((m) => m.alive).length, bosses: this.bosses, evo: [...this.evo],
        boss: this.mobs.find((m) => m.alive && m.boss)?.kind, uplinks: this.uplinksWon, grazes: this.grazes, dashCd: this.dashCd, seen: this.seen.length, perks: { ...this.perks }, over: this.over, quality: this.quality, fps: Math.round(this.gov.fps), leveling: this.leveling, paused: this.paused, hitstop: this.hitstop,
        skillCd: this.skillCd, skillMax: this.skillMax, mech: this.mechId, maxHp: this.maxHp,
        squad: this.squadOrder, wings: this.wings.map((w) => ({ x: w.x, y: w.y })), focus: !!this.focusTarget?.alive,
        autoLock: !!this.autoTarget?.alive,
        // player position in CSS px on the canvas (ignores screen shake); used by screenshot tooling
        screen: { x: this.canvas.clientWidth / 2 + (this.px - this.viewCamX) * this.zoom, y: this.canvas.clientHeight / 2 + (this.py - this.viewCamY) * this.zoom },
      }),
      setQuality: (v: QualityPref) => setQualityPref(v),
    };
    // cheat hooks only in dev builds or with ?debug in the URL
    if (!(import.meta.env.DEV || location.search.includes("debug"))) return;
    Object.assign(window.__controlsTest, {
      spawn: (n: number) => { for (let i = 0; i < n; i++) this.spawnMob(false); },
      spawnOffset: (dx: number, dy: number, kind?: string) => {
        this.spawnMob(false, kind ?? "walker", { x: this.px + dx, y: this.py + dy }, true);
      },
      setCombo: (n: number) => {
        this.comboCount = Math.max(0, n);
        this.comboTimer = n > 0 ? 8 : 0;
        this.pushHud();
      },
      skipTo: (t: number) => { this.time = t; },
      god: (v: boolean) => { this.godMode = v; },
      killBosses: () => { for (const m of this.mobs) if (m.alive && m.boss) this.killMob(m, 0, 0); },
      kill: () => { this.hp = 0; this.finish(false); },
      setPerk: (id: string, n: number) => { this.perks[id as PerkId] = n; },
      // enemy count the spawner believes is alive vs the real count (they should match)
      trash: () => ({ counted: this.aliveTrash, real: this.mobs.filter((m) => m.alive && !m.boss).length }),
      /** World snapshot for playtest bots: hostiles, their shots, blast circles and pickups. */
      threats: () => ({
        x: this.px, y: this.py,
        mobs: this.mobs.filter((m) => m.alive).map((m) => ({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, r: m.r, kind: m.kind, boss: m.boss, tele: m.telegraph, ax: m.aimX, ay: m.aimY })),
        shots: this.bullets.filter((b) => b.alive && !b.friendly).map((b) => ({ x: b.x, y: b.y, vx: b.vx, vy: b.vy })),
        blasts: this.hazards.filter((z) => z.alive).map((z) => ({ x: z.x, y: z.y, r: z.r, t: z.t })),
        picks: this.picks.filter((p) => p.alive).map((p) => ({ x: p.x, y: p.y, kind: p.kind })),
        uplink: this.uplink.active ? { x: this.uplink.x, y: this.uplink.y, r: this.uplink.r } : null,
      }),
      /** Fast-forward `n` sim steps without drawing (scripts/skill-gap.mjs). Call hold(true) first. */
      tick: (n: number) => { for (let i = 0; i < n && !this.leveling && !this.over; i++) this.step(STEP); },
      hold: (v: boolean) => this.hold(v),
      offered: () => this.offered,
      pick: (id: string) => this.choosePerk(id as PerkId),
      /** Run `n` sim steps + draws back to back and report CPU ms per step and per draw. */
      benchSteps: (n: number) => {
        let sim = 0;
        let draw = 0;
        for (let i = 0; i < n; i++) {
          const t0 = performance.now();
          this.step(STEP);
          const t1 = performance.now();
          this.draw();
          draw += performance.now() - t1;
          sim += t1 - t0;
        }
        return { stepMs: sim / n, drawMs: draw / n, mobs: this.mobs.filter((m) => m.alive).length, bullets: this.bullets.filter((b) => b.alive).length };
      },
    });
  }
  private godMode = false;
  private offered: PerkId[] = [];

  private announceMax = 2.4;
  private announce(text: string, t = 2.4) {
    this.announceText = text;
    this.announceT = t;
    this.announceMax = t;
  }

  private frame = (t: number) => {
    if (!this.running) return;
    const rawDt = (t - this.last) / 1000;
    const dt = Math.min(0.1, rawDt);
    this.last = t;
    if (!this.paused && !this.leveling && !this.over) this.gov.tick(Math.min(0.25, rawDt), this.quality, this.qualityPref);
    if (this.outroT > 0) this.stepOutro(dt);
    else if (this.held) this.acc = 0;
    else if (!this.paused && !this.leveling && !this.over) {
      if (this.hitstop > 0) this.hitstop -= dt;
      else {
        this.acc += dt;
        while (this.acc >= STEP) {
          this.step(STEP);
          this.acc -= STEP;
        }
      }
    } else {
      // Esc / P again while paused resumes (the step loop that normally reads it is frozen)
      const act = this.input.sample();
      if (act.pause && this.paused && !this.leveling && !this.over) this.pause(false);
    }
    this.draw();
    this.raf = requestAnimationFrame(this.frame);
  };

  private step(dt: number) {
    this.prevPx = this.px;
    this.prevPy = this.py;
    this.prevCamX = this.camX;
    this.prevCamY = this.camY;
    this.prevAim = this.aim;
    this.prevFireAim = this.fireAim;
    this.iMobs.snap(this.mobs);
    this.iBullets.snap(this.bullets);
    this.iPicks.snap(this.picks);
    const act = this.input.sample();
    // Esc / P: pause and tell React (pushHud) so the pause menu shows and portals get gameplayStop
    if (act.pause) this.pause(!this.paused);
    if (this.paused) return;

    const stats = this.base!;
    this.time += dt;
    this.invuln = Math.max(0, this.invuln - dt);
    this.shield = Math.max(0, this.shield - dt);
    this.coils = Math.max(0, this.coils - dt);
    this.skillCd = Math.max(0, this.skillCd - dt);
    this.dashT = Math.max(0, this.dashT - dt);
    this.dashCd = Math.max(0, this.dashCd - dt);
    this.updateView();
    this.seen.length = 0;
    for (const m of this.mobs) if (m.alive && seenIn(this.view, m.x, m.y, m.r * 0.5)) this.seen.push(m);
    this.tempoT = Math.max(0, this.tempoT - dt);
    this.braceT = Math.max(0, this.braceT - dt);
    this.rootT = Math.max(0, this.rootT - dt);
    this.wardT = Math.max(0, this.wardT - dt);
    this.aegisT = Math.max(0, this.aegisT - dt);
    this.sinceHit += dt;
    if (!this.bulwarkReady) {
      this.bulwarkT = Math.max(0, this.bulwarkT - dt);
      if (this.bulwarkT <= 0) this.bulwarkReady = true;
    }
    this.fireCd = Math.max(0, this.fireCd - dt);
    this.killBurst = Math.max(0, this.killBurst - dt * 14);
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.overdriveT = Math.max(0, this.overdriveT - dt);
    this.announceT = Math.max(0, this.announceT - dt);
    this.momentumT = Math.max(0, this.momentumT - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.comboCount = 0;
    }
    if ((this.perks.static ?? 0) > 0) {
      this.staticT -= dt;
      if (this.staticT <= 0) {
        this.staticT = 0.6;
        const tem = this.evo.has("tempest") ? 2 : 1;
        this.hurtCircle(this.px, this.py, 70 * tem, (2 + 2 * (this.perks.static ?? 0)) * tem, false);
        this.spawnRing(this.px, this.py, 70 * tem, 0.3, "#8fd0ff", 2);
      }
    }

    const odMult = this.overdriveT > 0 ? OVERDRIVE.speed : 1;
    const momMult = this.momentumT > 0 ? 1 + 0.1 * (this.perks.momentum ?? 0) : 1;
    const hd = MECH_MAP[this.mechId].handling;
    const moveK = moveMul(this.mechId, { tempo: this.tempoT > 0, rooted: this.rootT > 0, sealed: this.moltenT > 0 });
    const targetVX = act.moveX * stats.speed * odMult * momMult * moveK;
    const targetVY = act.moveY * stats.speed * odMult * momMult * moveK;
    const inputMag = Math.hypot(act.moveX, act.moveY);
    // Smooth, frame-rate independent velocity easing (exponential approach = critically
    // damped first-order: no overshoot, no jitter). Each mech keeps its own feel, but
    // heavy frames no longer feel stuck and light ones no longer slide on ice.
    const accelRate = 8 + hd.accel * 0.6;
    const brakeRate = 8 + hd.brake * 0.6;
    let rate = inputMag > 0.05 ? accelRate : brakeRate;
    // reversing direction bites as hard as braking, so turnarounds feel crisp
    if (inputMag > 0.05 && targetVX * this.pvx + targetVY * this.pvy < 0) rate = Math.max(accelRate, brakeRate);
    const accelK = 1 - Math.exp(-rate * dt);
    this.pvx += (targetVX - this.pvx) * accelK;
    this.pvy += (targetVY - this.pvy) * accelK;
    if (Math.hypot(this.pvx, this.pvy) < 0.5 && inputMag <= 0.05) {
      this.pvx = 0;
      this.pvy = 0;
    }
    if (act.dash && this.dashCd <= 0 && this.rootT <= 0) {
      this.dashA = dashAngle(act.moveX, act.moveY, this.pvx, this.pvy, this.aim);
      this.dashT = DASH.time;
      this.dashCd = DASH.cooldown;
      this.invuln = Math.max(this.invuln, DASH.invuln);
      this.audio.dash();
      buzz("dash");
      this.spawnRing(this.px, this.py, 40, 0.25, MECH_MAP[this.mechId].accent, 2.5);
    }
    if (this.dashT > 0) {
      this.pvx = Math.cos(this.dashA) * DASH.speed;
      this.pvy = Math.sin(this.dashA) * DASH.speed;
      const g = this.allocFx();
      if (g) {
        g.alive = true; g.kind = 4; g.x = this.px; g.y = this.py; g.vx = 0; g.vy = 0; g.vr = 0;
        g.rot = this.aim; g.life = g.max = 0.22; g.size = 1; g.color = "#fff";
      }
    }
    this.px += this.pvx * dt;
    this.py += this.pvy * dt;
    this.px = Math.max(40, Math.min(WORLD - 40, this.px));
    this.py = Math.max(40, Math.min(WORLD - 40, this.py));
    this.resolvePlayerWrecks();

    const spd = Math.hypot(this.pvx, this.pvy);
    this.audio.setThrust(spd / Math.max(1, stats.speed));
    if (spd > 8) this.lastYaw = Math.atan2(-this.pvx, -this.pvy);

    const cssW = this.canvas.clientWidth;
    const cssH = this.canvas.clientHeight;
    // Player-driven aim: right stick / mouse / tap position aims. With no aim
    // input the guns keep the last manual heading briefly, then follow the
    // direction of travel. Never auto-targets; "light" assist only nudges
    // toward an enemy already inside a tiny cone around the crosshair.
    let aimAng = this.aim;
    this.aimManual = false;
    const assist = getAimAssistPref();
    // Auto aim only steps in when the player is not aiming (touch: right thumb up).
    // Pointer aim on desktop counts as aiming, so mouse players keep full control.
    const autoOn = assist === "auto" && !act.hasAim;
    this.autoTarget = autoOn
      ? pickAutoTarget(this.px, this.py, this.seen, Math.max(320, stats.range * 1.3), this.autoTarget)
      : null;
    if (act.hasAim) {
      if (act.stickAim) {
        // thumb stick: filter tremor without adding lag to flicks
        aimAng = smoothAim(this.aim, Math.atan2(act.aimY, act.aimX), dt);
      } else {
        // pointer: exact. Screen -> world through the camera the player is looking at
        // (last drawn frame), measured from the gun's true position.
        const ax = this.viewCamX + (act.aimX - cssW / 2) / this.zoom - this.px;
        const ay = this.viewCamY + (act.aimY - cssH / 2) / this.zoom - this.py;
        if (Math.hypot(ax, ay) > 4) aimAng = Math.atan2(ay, ax);
      }
      this.aimManual = true;
      this.aimHold = assist === "auto" ? 0.25 : 0.9;
    } else if (this.aimHold > 0) {
      this.aimHold -= dt;
    } else if (this.autoTarget) {
      // lead the target by the main gun's flight time so shots meet fast enemies
      const tg = this.autoTarget;
      const d = Math.hypot(tg.x - this.px, tg.y - this.py);
      const fly = leadTime(d, muzzleSpeed(MECH_MAP[this.mechId].weapon));
      const want = Math.atan2(tg.y + tg.vy * fly - this.py, tg.x + tg.vx * fly - this.px);
      aimAng = this.aim + angleDiff(this.aim, want) * (1 - Math.exp(-AUTO_TURN_RATE * dt));
    } else if (inputMag > 0.05) {
      // ease toward heading so releasing the aim stick doesn't snap the guns
      const want = Math.atan2(act.moveY, act.moveX);
      aimAng = this.aim + angleDiff(this.aim, want) * (1 - Math.exp(-10 * dt));
    }
    this.aim = aimAng;
    // "auto" + aim stick: thumb-sized assist cone; "light" (or mouse/tap aim): the tiny one
    const fireAng = !this.aimManual
      ? aimAng
      : assist === "auto" && act.stickAim
        ? applyAimAssist(aimAng, this.px, this.py, this.seen, THUMB_ASSIST)
        : assist === "light" || assist === "auto"
          ? applyAimAssist(aimAng, this.px, this.py, this.seen)
          : aimAng;
    this.fireAim = fireAng;
    const aimX = Math.cos(fireAng);
    const aimY = Math.sin(fireAng);

    // Camera: critically damped spring (SmoothDamp) toward the player plus a small
    // look-ahead in the aim and travel directions. Frame-rate independent, never overshoots.
    const leadT = 0.16;
    let lx = this.pvx * leadT;
    let ly = this.pvy * leadT;
    const lm = Math.hypot(lx, ly);
    if (lm > 70) {
      lx *= 70 / lm;
      ly *= 70 / lm;
    }
    const tx = this.px + Math.cos(aimAng) * 40 + lx;
    const ty = this.py + Math.sin(aimAng) * 40 + ly;
    const omega = 2 / 0.2;
    const xk = omega * dt;
    const ek = 1 / (1 + xk + 0.48 * xk * xk + 0.235 * xk * xk * xk);
    {
      const cx = this.camX - tx;
      const tmp = (this.camVX + omega * cx) * dt;
      this.camVX = (this.camVX - omega * tmp) * ek;
      this.camX = tx + (cx + tmp) * ek;
      const cy = this.camY - ty;
      const tmpY = (this.camVY + omega * cy) * dt;
      this.camVY = (this.camVY - omega * tmpY) * ek;
      this.camY = ty + (cy + tmpY) * ek;
    }

    if (this.fireCd <= 0) {
      this.shoot(aimX, aimY);
      const slip = fireIntervalMul(this.mechId, Math.hypot(this.pvx, this.pvy), stats.speed);
      this.fireCd = slip / (stats.fire * (this.overdriveT > 0 ? OVERDRIVE.fire : 1));
    }
    if (act.skill && this.skillCd <= 0) this.castSkill(aimX, aimY);
    if (act.squad) this.setSquad(act.squad);
    this.updateWingmen(dt, fireAng);

    if ((this.perks.repair ?? 0) > 0) {
      this.hp = Math.min(this.maxHp, this.hp + dt * 3.2 * (this.perks.repair ?? 0));
    }
    if (this.mechId === "cross") {
      if (this.wardT > 0) this.hp = Math.min(this.maxHp, this.hp + dt * this.maxHp * (ABILITY.cross.healFrac / ABILITY.cross.ward));
      if (this.hp < this.maxHp * ABILITY.cross.mendBelow && this.sinceHit > ABILITY.cross.mendDelay) {
        this.hp = Math.min(this.maxHp, this.hp + dt * this.maxHp * ABILITY.cross.mendFrac);
      }
    }
    if (this.mechId === "aether" && this.sinceHit > ABILITY.aether.glideDelay) {
      this.hp = Math.min(this.maxHp, this.hp + dt * this.maxHp * ABILITY.aether.glideFrac);
    }
    if (this.mechId === "kite") {
      this.kiteFast = Math.hypot(this.pvx, this.pvy) > (this.base?.speed ?? 1) * ABILITY.kite.slip;
      if (this.kiteFast && !this.kiteBufferReady) {
        this.kiteBufferT -= dt;
        if (this.kiteBufferT <= 0) this.kiteBufferReady = true;
      }
    }
    if (this.mechId === "storm" && this.stormCoil < this.stormCoilMax && this.sinceHit > ABILITY.storm.coilDelay) {
      this.stormCoil = Math.min(this.stormCoilMax, this.stormCoil + ABILITY.storm.coilRegen * dt);
    }
    if (this.hitSfxT > 0) this.hitSfxT -= dt;

    this.spawnAcc += dt;
    const intensity = this.progress();
    let bossAlive = false;
    for (const q of this.mobs) if (q.alive && q.boss) { bossAlive = true; break; }
    const pace = this.cfg.scripted
      ? paceMultiplier(this.time, { bossAlive, uplinkActive: this.uplink.active })
      : bossAlive ? 0.7 : 1;
    const interval = baseSpawnInterval(intensity, this.sector) / (pace * this.cfg.spawnRate);
    if (this.cfg.scripted) this.runPaceEvents();
    this.runWaves();
    this.updateCamp(dt);
    this.updateSkills(dt);
    this.updateZones(dt);
    if (this.surgeT > 0) this.surgeT -= dt;
    const cap = aliveCap(this.sector, this.time, this.surgeT > 0);
    while (this.spawnAcc >= interval) {
      this.spawnAcc -= interval;
      if (this.aliveTrash >= cap) {
        this.spawnAcc = 0;
        break;
      }
      // a pack walks in together from one side: a wall to cut a hole in, not static noise
      const n = packSize(this.sector, this.time, Math.random());
      const lead = this.spawnMob(false);
      for (let i = 1; lead && i < n; i++) {
        const kind = lead.kind === "swarm" ? "swarm" : "drone";
        this.spawnMob(false, kind, { x: lead.x + (Math.random() - 0.5) * 110, y: lead.y + (Math.random() - 0.5) * 110 });
      }
    }
    if (this.cfg.scripted) {
      if (this.bossIdx < BOSS_TIMES.length && this.time >= BOSS_TIMES[this.bossIdx]!) {
        this.bossIdx += 1;
        this.spawnMob(true);
      }
    } else if (this.bossQueue < this.cfg.bosses.length && !bossAlive) {
      // boss modes: next boss a few seconds after the previous one falls
      this.bossWait -= dt;
      if (this.bossWait <= 0) {
        this.spawnMob(true, this.cfg.bosses[this.bossQueue]);
        this.bossQueue += 1;
        this.bossWait = this.cfg.bossDelay + 1.5;
      }
    }
    const sec = this.cfg.scripted ? Math.min(2, Math.floor(this.time / SECTOR_LEN)) : this.sector;
    if (sec !== this.sector) {
      this.sector = sec;
      this.announce(SECTORS[sec]!.name, 2.8);
      this.seedWrecks();
      this.scorch.length = 0;
      this.audio.alert();
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.1);
    }
    this.updateHazards(dt);
    if (this.cfg.scripted) this.updateUplink(dt);

    this.updateMobs(dt, aimX, aimY);
    void this.nextBossAt;
    this.updateBullets(dt);
    this.flushNova();
    this.updatePicks(dt, stats.magnet);
    this.updateFx(dt);
    this.updateRings(dt);
    this.updateFloats(dt);

    this.hudT += dt;
    if (this.hudT > 0.08) {
      this.hudT = 0;
      this.pushHud();
    }
    this.audio.tickMusic(dt, intensity);

    if (this.hp <= 0) this.finish(false);
    else if (this.cfg.endWhenBossesDown && this.bossQueue >= this.cfg.bosses.length && this.bossKills >= this.cfg.bosses.length) this.finish(true);
    else if (this.time >= this.cfg.duration) this.finish(!this.cfg.endWhenBossesDown);
  }

  /** Issue a squad order (HUD button, 1/2/3, pad X/Y/B). */
  private setSquad(order: SquadOrder) {
    this.squadUsed = true;
    this.squadFlashT = 0.5;
    if (order === this.squadOrder) return;
    this.squadOrder = order;
    this.focusTarget = null;
    const def = SQUAD_ORDERS.find((o) => o.id === order)!;
    this.spawnFloat(this.px, this.py - 34, def.name.toUpperCase(), "#7fe8ff");
    for (const w of this.wings) this.spawnRing(w.x, w.y, 26, 0.3, "#7fe8ff", 2);
    if (order === "regroup") this.spawnRing(this.px, this.py, 46, 0.35, "#7fe8ff", 3);
    this.audio.ui("confirm");
  }

  /** Move the escort toward its formation slots, pick targets and fire. */
  private updateWingmen(dt: number, fireAng: number) {
    const stats = this.base!;
    const order = this.squadOrder;
    const tune = SQUAD[order];
    this.squadFlashT = Math.max(0, this.squadFlashT - dt);
    // make the differentiator visible in the first seconds of every run
    if (!this.squadIntro && this.time > 1.2) {
      this.squadIntro = true;
      if (this.announceT <= 0) this.announce("WINGMEN ONLINE", 2);
    }
    if (order === "focus") {
      this.focusTarget = pickFocusTarget(this.px, this.py, fireAng, this.seen, this.focusTarget, tune.range);
    } else {
      this.focusTarget = null;
    }
    const playerDps = stats.dmg * stats.fire * weaponDamageMul(this.mechId);
    const dmg = wingmanShotDamage(order, playerDps) * (this.overdriveT > 0 ? 1.25 : 1);
    // follow rate: snappy enough to keep formation at full sprint, soft enough to read as flight
    const follow = 1 - Math.exp(-(order === "regroup" ? 14 : 9) * dt);
    for (let i = 0; i < this.wings.length; i++) {
      const w = this.wings[i]!;
      w.prevX = w.x;
      w.prevY = w.y;
      w.prevAng = w.ang;
      const slot = slotFor(order, i, this.wings.length, this.px, this.py, this.aim, this.time);
      w.x += (slot.x - w.x) * follow;
      w.y += (slot.y - w.y) * follow;
      // a big jump (respawn-like teleports) snaps instead of streaking across the map
      if (Math.hypot(slot.x - w.x, slot.y - w.y) > 400) {
        w.x = w.prevX = slot.x;
        w.y = w.prevY = slot.y;
      }
      w.flash = Math.max(0, w.flash - dt);
      w.fireCd -= dt;
      let target: Mob | null = null;
      if (order === "focus") target = this.focusTarget;
      else if (order === "spread") target = nearestTarget(w.x, w.y, this.seen, tune.range);
      let shotAng = target ? Math.atan2(target.y - w.y, target.x - w.x) : fireAng;
      // lead a moving target a little so shots land on fast enemies
      if (target) {
        const d = Math.hypot(target.x - w.x, target.y - w.y);
        const tFly = d / SQUAD.shotSpeed;
        shotAng = Math.atan2(target.y + target.vy * tFly - w.y, target.x + target.vx * tFly - w.x);
      }
      w.target = target;
      w.ang += angleDiff(w.ang, shotAng) * (1 - Math.exp(-16 * dt));
      // only fire when there is something to hit (Regroup covers the player's aim line)
      const hasWork = !!target || (order === "regroup" && this.nearestMob() !== null);
      if (w.fireCd <= 0 && hasWork) {
        w.fireCd = tune.interval * (this.overdriveT > 0 ? 0.8 : 1);
        const life = tune.range / SQUAD.shotSpeed;
        const mx = w.x + Math.cos(shotAng) * 12;
        const my = w.y + Math.sin(shotAng) * 12;
        if (order === "spread") {
          this.spawnFriendly(mx, my, shotAng - 0.05, SQUAD.shotSpeed, 3.5, dmg * 0.5, life, 0, 0, "#9ff0ff");
          this.spawnFriendly(mx, my, shotAng + 0.05, SQUAD.shotSpeed, 3.5, dmg * 0.5, life, 0, 0, "#9ff0ff");
        } else {
          this.spawnFriendly(mx, my, shotAng, SQUAD.shotSpeed, order === "focus" ? 4.5 : 3.5, dmg, life, 0, 0, "#7fe8ff");
        }
        w.flash = 0.06;
      } else if (w.fireCd < 0) {
        w.fireCd = 0;
      }
    }
    // Regroup: wingmen shoot down enemy fire that reaches them
    if (order === "regroup") {
      const r = SQUAD.interceptR;
      for (const b of this.bullets) {
        if (!b.alive || b.friendly) continue;
        for (const w of this.wings) {
          const dx = b.x - w.x;
          const dy = b.y - w.y;
          const rr = r + b.r;
          if (dx * dx + dy * dy < rr * rr) {
            b.alive = false;
            b.ret = 0;
            this.burst(b.x, b.y, 3, "#7fe8ff");
            w.flash = 0.06;
            break;
          }
        }
      }
    }
  }

  private resolvePlayerWrecks() {
    for (const w of this.wrecks) {
      const dx = this.px - w.x;
      const dy = this.py - w.y;
      const d = Math.hypot(dx, dy);
      const min = 18 + w.r;
      if (d < min && d > 0.001) {
        const p = (min - d) / d;
        this.px += dx * p;
        this.py += dy * p;
      }
    }
  }

  private lastBullet: Bullet | null = null;

  private nearestMob(): Mob | null {
    let best: Mob | null = null;
    let bd = 1e12;
    for (const m of this.mobs) {
      if (!m.alive) continue;
      const d = (m.x - this.px) ** 2 + (m.y - this.py) ** 2;
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /** Nearest alive mob other than `exclude`, within `maxDist` of (x, y) — arc-weapon chain targeting. */
  private nearestMobExcept(exclude: Mob, x: number, y: number, maxDist: number): Mob | null {
    if (this.gridLive) return this.grid.nearest(x, y, maxDist, exclude);
    let best: Mob | null = null;
    let bd = maxDist * maxDist;
    for (const m of this.mobs) {
      if (!m.alive || m === exclude) continue;
      const d = (m.x - x) ** 2 + (m.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  private shoot(ax: number, ay: number) {
    const stats = this.base!;
    const mech = MECH_MAP[this.mechId];
    const forks = 1 + (this.perks.fork ?? 0);
    const pierce = this.perks.pierce ?? 0;
    const spreadN = 1 + 0.15 * (this.perks.spread ?? 0);
    const colors: Record<string, string> = {
      beam: "#7ad8f0",
      gatling: "#e8c4a0",
      melee: "#e8d090",
      shotgun: "#e0a878",
      fang: "#7ae0a0",
      arc: "#8fd0ff",
      mortar: "#c9a25a",
      lance: "#fff0c0",
      mote: "#ffd08a",
      ember: "#ff8a3a",
      tether: "#ff8ab0",
    };
    // lat: sideways barrel offset (px) so twin guns fire parallel to the aim line, not at an angle
    const fireOne = (ang: number, speed: number, r: number, life: number, extra = 0, forceExplode = 0, lat = 0) => {
      const b = this.bulletSlots.take(this.bullets);
      this.lastBullet = b ?? null;
      if (!b) return;
      b.alive = true;
      b.x = this.px + Math.cos(ang) * 22 - Math.sin(ang) * lat;
      b.y = this.py + Math.sin(ang) * 22 + Math.cos(ang) * lat;
      b.launch = true;
      b.ox = this.px + Math.cos(ang) * 8 - Math.sin(ang) * lat;
      b.oy = this.py + Math.sin(ang) * 8 + Math.cos(ang) * lat;
      b.vx = Math.cos(ang) * speed;
      b.vy = Math.sin(ang) * speed;
      const isCrit = Math.random() < stats.crit;
      b.r = r;
      b.dmg = stats.dmg * weaponDamageMul(this.mechId) * (isCrit ? 2.2 : 1) + extra;
      b.life = life;
      b.pierce = pierce + (mech.weapon === "lance" ? 3 : 0) + (this.evo.has("railstorm") ? 2 : 0);
      if (this.evo.has("railstorm")) b.dmg *= 1.25;
      b.friendly = true;
      b.homing = mech.weapon === "fang" ? 2.4 : mech.weapon === "mote" ? 3.4 : 0;
      b.ret = 0;
      b.explode =
        forceExplode + ((this.perks.explosive ?? 0) > 0 ? 18 + 10 * (this.perks.explosive ?? 0) : 0);
      b.color = colors[mech.weapon] ?? "#9fd";
      b.crit = isCrit;
      b.chain = mech.weapon === "arc" ? 2 + pierce : 0;
    };
    const baseAng = Math.atan2(ay, ax);
    if (mech.weapon === "beam") {
      for (let i = 0; i < forks; i++) {
        const o = (i - (forks - 1) / 2) * 0.12;
        fireOne(baseAng + o, 720, 4.5, stats.range / 720, 0, 0, -4);
        fireOne(baseAng + o, 720, 3.5, stats.range / 720, 0, 0, 4);
      }
    } else if (mech.weapon === "gatling") {
      for (let i = 0; i < forks; i++) {
        // no random bloom: rounds go down the aim line, alternating left/right barrel
        const o = (i - (forks - 1) / 2) * 0.1;
        fireOne(baseAng + o, 820, 3.2, stats.range / 820, 0, 0, this.gatSide * 4);
      }
      this.gatSide = -this.gatSide;
    } else if (mech.weapon === "melee") {
      const arc = 0.7 * spreadN;
      const n = 5 + forks;
      for (let i = 0; i < n; i++) {
        const o = -arc + (arc * 2 * i) / (n - 1);
        fireOne(baseAng + o, 420 * (stats.range / 150), 10, 0.16, stats.dmg * 0.2);
      }
    } else if (mech.weapon === "shotgun") {
      const pellets = 5 + forks;
      for (let i = 0; i < pellets; i++) {
        const o = (i - (pellets - 1) / 2) * 0.16 * spreadN;
        fireOne(baseAng + o, 640, 4, stats.range / 640);
      }
    } else if (mech.weapon === "arc") {
      for (let i = 0; i < forks; i++) {
        const o = (i - (forks - 1) / 2) * 0.1;
        fireOne(baseAng + o, 640, 3.5, stats.range / 640);
      }
    } else if (mech.weapon === "mortar") {
      for (let i = 0; i < forks; i++) {
        const o = (i - (forks - 1) / 2) * 0.08;
        fireOne(baseAng + o, 300, 6, 0.9, 0, 34);
      }
    } else if (mech.weapon === "mote") {
      // slow drifting light motes that curl onto targets
      const n = 2 + forks;
      for (let i = 0; i < n; i++) {
        const o = (i - (n - 1) / 2) * 0.35 * spreadN;
        fireOne(baseAng + o, 340, 5, stats.range / 300);
      }
    } else if (mech.weapon === "ember") {
      // short furnace spray; embers pop in tiny bursts
      const pellets = 6 + forks;
      for (let i = 0; i < pellets; i++) {
        // even fan centred on the aim line (was random scatter); speeds staggered for a spray look
        const o = ((i + 0.5) / pellets - 0.5) * 0.7 * spreadN;
        fireOne(baseAng + o, 420 + (((i * 5) % pellets) / pellets) * 120, 4.5, stats.range / 480, 0, 14);
      }
    } else if (mech.weapon === "tether") {
      // tethered blades fly out, then snap back to the frame (hitting on both legs)
      for (let i = 0; i < forks; i++) {
        const o = (i - (forks - 1) / 2) * 0.22;
        const life = (stats.range / 560) * 2;
        fireOne(baseAng + o, 560, 7, life);
        const b = this.lastBullet;
        if (b) {
          b.ret = life / 2;
          b.pierce = 4 + pierce;
        }
      }
    } else if (mech.weapon === "lance") {
      for (let i = 0; i < forks; i++) {
        const o = (i - (forks - 1) / 2) * 0.06;
        fireOne(baseAng + o, 780, 5, stats.range / 780);
      }
    } else {
      for (let i = 0; i < forks; i++) {
        const o = (i - (forks - 1) / 2) * 0.14;
        fireOne(baseAng + o, 560, 5, stats.range / 560);
      }
    }
    const drones = (this.perks.drone ?? 0) + (this.evo.has("hive") ? 2 : 0);
    for (let d = 0; d < drones; d++) {
      const a = this.time * 2.4 + (d * Math.PI * 2) / drones;
      const ox = this.px + Math.cos(a) * 42;
      const oy = this.py + Math.sin(a) * 42;
      const b = this.bulletSlots.take(this.bullets);
      if (!b) continue;
      b.alive = true;
      b.x = ox;
      b.y = oy;
      b.vx = ax * 520;
      b.vy = ay * 520;
      b.r = 3.5;
      b.dmg = stats.dmg * 0.45;
      b.life = 0.7;
      b.pierce = 0;
      b.friendly = true;
      b.homing = this.evo.has("hive") ? 3 : 0;
      b.explode = 0;
      b.color = "#c5cdd6";
      b.crit = false;
      b.chain = 0;
    }
    if (this.coils > 0) {
      for (let i = 0; i < 3; i++) {
        const a = this.time * 4 + (i * Math.PI * 2) / 3;
        this.hurtCircle(this.px + Math.cos(a) * 50, this.py + Math.sin(a) * 50, 22, stats.dmg * 0.35, false);
      }
    }
    this.spawnRing(
      this.px + Math.cos(baseAng) * 24,
      this.py + Math.sin(baseAng) * 24,
      13,
      0.1,
      colors[mech.weapon] ?? "#9fd",
      2,
    );
    this.audio.fire(mech.weapon);
  }

  private castSkill(ax: number, ay: number) {
    const stats = this.base!;
    const id = this.mechId;
    const mag = Math.hypot(ax, ay) || 1;
    const ux = ax / mag;
    const uy = ay / mag;
    const ang = Math.atan2(uy, ux);
    this.skillCd = this.skillMax;
    this.audio.skill();
    buzz("skill");
    // a small kick, not a screen-filling shake
    this.trauma = Math.min(1, this.trauma + 0.12);
    const accent = MECH_MAP[id].accent;
    if (id === "aether") {
      const A = ABILITY.aether;
      this.spawnFriendly(this.px, this.py, ang, A.beamSpeed, A.beamR, stats.dmg * A.beamDmg, A.beamLife, A.beamPierce, 0, "#b8f6ff");
      this.spawnRing(this.px + ux * 28, this.py + uy * 28, 18, 0.16, accent, 1.5);
    } else if (id === "forge") {
      const A = ABILITY.forge;
      this.rootT = A.root;
      this.braceT = A.root;
      for (let i = 0; i < A.shells; i++) {
        const o = (i - (A.shells - 1) / 2) * A.spread;
        this.spawnFriendly(this.px, this.py, ang + o, A.shellSpeed, A.shellR, stats.dmg * A.shellDmg, A.shellLife, 0, A.shellExplode, "#e8a070");
      }
      this.spawnRing(this.px + ux * 20, this.py + uy * 20, 28, 0.2, "#e8a070", 2);
    } else if (id === "scythe") {
      const A = ABILITY.scythe;
      const fromX = this.px;
      const fromY = this.py;
      this.invuln = A.iFrame;
      const dest = this.clampWorld(this.px + ux * A.dash, this.py + uy * A.dash);
      this.px = dest.x;
      this.py = dest.y;
      const steps = 6;
      for (let i = 0; i <= steps; i++) {
        const t2 = i / steps;
        const x = fromX + (this.px - fromX) * t2;
        const y = fromY + (this.py - fromY) * t2;
        this.hurtCircle(x, y, A.trailR, stats.dmg * (A.trailDmg / steps), false);
        this.burst(x, y, 1, accent);
      }
      this.spawnRing(this.px, this.py, 22, 0.16, accent, 1.5);
    } else if (id === "dune") {
      const A = ABILITY.dune;
      this.aegisT = A.aegis;
      this.aegisAng = ang;
      for (const m of this.mobs) {
        if (!m.alive) continue;
        const dx = m.x - this.px;
        const dy = m.y - this.py;
        const d = Math.hypot(dx, dy);
        const facing = dx * ux + dy * uy;
        if (d < A.shoveR && d > 0.1 && facing > 0) {
          m.x += (dx / d) * A.shove;
          m.y += (dy / d) * A.shove;
          this.hurtMob(m, stats.dmg * A.shoveDmg, 0, false, true);
        }
      }
      this.spawnRing(this.px + ux * 36, this.py + uy * 36, 34, 0.22, "#e8c49a", 2);
    } else if (id === "serpent") {
      this.coils = ABILITY.serpent.orbit;
      this.spawnRing(this.px, this.py, 36, 0.18, accent, 1.5);
    } else if (id === "storm") {
      const A = ABILITY.storm;
      const p = this.clampWorld(this.px + ux * A.netReach, this.py + uy * A.netReach);
      this.openZone({ kind: "net", x: p.x, y: p.y, x2: p.x, y2: p.y, r: A.netR, t: A.net, tick: 0.15, dmg: stats.dmg * A.netDmg, color: "#8fd0ff", arm: 0 });
      this.spawnRing(p.x, p.y, 40, 0.2, "#8fd0ff", 1.5);
    } else if (id === "vulture") {
      const A = ABILITY.vulture;
      for (let i = 0; i < A.mines; i++) {
        const p = this.clampWorld(this.px + ux * (50 + i * A.mineGap), this.py + uy * (50 + i * A.mineGap));
        this.openZone({ kind: "mine", x: p.x, y: p.y, x2: p.x, y2: p.y, r: A.mineR, t: A.mineLife, tick: 0, dmg: stats.dmg * A.mineDmg, color: "#c9d36a", arm: A.mineArm });
      }
      this.spawnRing(this.px, this.py, 16, 0.14, accent, 1.5);
    } else if (id === "moth") {
      const A = ABILITY.moth;
      const p = this.clampWorld(this.px + ux * A.lureReach, this.py + uy * A.lureReach);
      this.lure = { t: A.lure, x: p.x, y: p.y, r: A.lureR };
      this.spawnRing(p.x, p.y, 28, 0.24, accent, 2);
    } else if (id === "kiln") {
      const A = ABILITY.kiln;
      this.moltenT = A.seal;
      this.moltenTick = 0;
      this.invuln = A.seal;
      this.spawnRing(this.px, this.py, 32, 0.22, accent, 2);
    } else if (id === "kite") {
      const A = ABILITY.kite;
      const fromX = this.px;
      const fromY = this.py;
      this.invuln = Math.max(this.invuln, A.iFrame);
      this.kiteBufferReady = true;
      const dest = this.clampWorld(this.px + ux * A.dash, this.py + uy * A.dash);
      this.px = dest.x;
      this.py = dest.y;
      this.openZone({ kind: "ribbon", x: fromX, y: fromY, x2: this.px, y2: this.py, r: A.lineR, t: A.line, tick: 0, dmg: stats.dmg * A.lineDmg, color: accent, arm: 0 });
      this.spawnRing(this.px, this.py, 16, 0.14, accent, 1.5);
    } else if (id === "cross") {
      this.wardT = ABILITY.cross.ward;
      this.spawnRing(this.px, this.py, 26, 0.28, accent, 1.5);
    }
  }

  private clampWorld(x: number, y: number) {
    return { x: Math.max(40, Math.min(WORLD - 40, x)), y: Math.max(40, Math.min(WORLD - 40, y)) };
  }

  private spawnFriendly(x: number, y: number, ang: number, speed: number, r: number, dmg: number, life: number, pierce: number, explode: number, color: string) {
    const b = this.bulletSlots.take(this.bullets);
    if (!b) return;
    b.alive = true;
    b.x = x;
    b.y = y;
    b.vx = Math.cos(ang) * speed;
    b.vy = Math.sin(ang) * speed;
    b.r = r;
    b.dmg = dmg;
    b.life = life;
    b.pierce = pierce;
    b.friendly = true;
    b.homing = 0;
    b.explode = explode;
    b.color = color;
    b.crit = false;
    b.chain = 0;
    b.ret = 0;
  }

  private openZone(z: Omit<Zone, "alive">) {
    const slot = this.zones.find((q) => !q.alive);
    if (!slot) return;
    Object.assign(slot, z, { alive: true });
  }

  private updateZones(dt: number) {
    const A = ABILITY;
    for (const z of this.zones) {
      if (!z.alive) continue;
      z.t -= dt;
      z.arm = Math.max(0, z.arm - dt);
      z.tick -= dt;
      if (z.kind === "mine") {
        if (z.arm > 0) continue;
        let tripped = z.t <= 0;
        if (!tripped) {
          for (const m of this.mobs) {
            if (!m.alive) continue;
            if ((m.x - z.x) ** 2 + (m.y - z.y) ** 2 < (z.r + m.r) * (z.r + m.r)) { tripped = true; break; }
          }
        }
        if (tripped) {
          z.alive = false;
          this.hurtCircle(z.x, z.y, z.r, z.dmg, false);
          this.spawnRing(z.x, z.y, z.r, 0.22, z.color, 2);
          this.audio.explode();
        }
        continue;
      }
      if (z.t <= 0) { z.alive = false; continue; }
      if (z.tick > 0) continue;
      z.tick = z.kind === "ribbon" ? A.kite.lineTick : z.kind === "scorch" ? A.vulture.craterTick : A.storm.netTick;
      for (const m of this.mobs) {
        if (!m.alive) continue;
        const hit = z.kind === "ribbon"
          ? distToSegment(m.x, m.y, z.x, z.y, z.x2, z.y2) < z.r + m.r * 0.35
          : (m.x - z.x) ** 2 + (m.y - z.y) ** 2 < (z.r + m.r) * (z.r + m.r);
        if (hit) this.hurtMob(m, z.dmg, 0, false, true, "dot");
      }
    }
  }

  private paceFor(m: Mob): number {
    let mul = 1;
    if (this.mechId === "moth" && inWake(this.px, this.py, this.aim, m.x, m.y, ABILITY.moth.wakeR)) mul *= ABILITY.moth.wakeSlow;
    for (const z of this.zones) {
      if (!z.alive || z.kind !== "net" || z.arm > 0) continue;
      if ((m.x - z.x) ** 2 + (m.y - z.y) ** 2 < (z.r + m.r) * (z.r + m.r)) mul *= ABILITY.storm.netSlow;
    }
    return mul;
  }

  private maybeCrater(x: number, y: number, explode: number, dmg: number) {
    if (this.mechId !== "vulture" || explode < ABILITY.vulture.craterMin) return;
    this.openZone({
      kind: "scorch", x, y, x2: x, y2: y, r: ABILITY.vulture.craterR, t: ABILITY.vulture.crater,
      tick: 0.05, dmg: dmg * ABILITY.vulture.craterDmg, color: "#d6f07a", arm: 0,
    });
  }

  private spawnMob(boss: boolean, kindOverride?: string, at?: { x: number; y: number }, force = false): Mob | undefined {
    if (!boss && !force && this.aliveTrash >= aliveCap(this.sector, this.time, this.surgeT > 0)) return undefined;
    const m = this.mobs.find((x) => !x.alive);
    if (!m) return undefined;
    if (!boss) this.aliveTrash += 1;
    const entry = at ?? entryPoint(this.view, Math.random() * Math.PI * 2, 45 + Math.random() * 60, WORLD);
    m.x = entry.x;
    m.y = entry.y;
    m.x = Math.max(30, Math.min(WORLD - 30, m.x));
    m.y = Math.max(30, Math.min(WORLD - 30, m.y));
    const t = this.progress();
    const scale = 1 + t * 1.9;
    m.elite = "";
    m.phase = 0;
    m.shieldHp = 0;
    m.shieldMax = 0;
    m.boss = boss;
    if (boss) {
      const kind: BossKind = (kindOverride as BossKind | undefined) ?? (["titan", "ace", "warden"] as const)[Math.min(2, this.bosses)]!;
      m.kind = kind;
      m.r = kind === "warden" ? 40 : kind === "ace" ? 28 : 36;
      m.hp = (kind === "warden" ? 1900 : kind === "ace" ? 1350 : 600) * scale * this.cfg.bossHp;
      m.speed = kind === "ace" ? 150 : kind === "warden" ? 52 : 88;
      m.dmg = kind === "warden" ? 24 : kind === "ace" ? 22 : 26;
      m.xp = kind === "warden" ? 90 : 48;
      m.fireCd = 1.2;
      m.special = kind === "ace" ? 3.2 : 4;
      this.bosses += 1;
      this.announce(kind === "warden" ? "CORE WARDEN AWAKENS" : kind === "ace" ? "ACE INBOUND" : "TITAN BREACH");
      this.audio.bossAlert();
    } else {
      let kind = kindOverride;
      if (!kind) {
        kind = trashKind(this.sector, this.time, t, Math.random());
        if (kind === "swarm") {
          const extra = swarmExtras(this.sector, this.time);
          for (let i = 0; i < extra; i++) this.spawnMob(false, "swarm", { x: m.x + (Math.random() - 0.5) * 60, y: m.y + (Math.random() - 0.5) * 60 });
        }
      }
      m.kind = kind;
      const d = TRASH_STATS[kind as keyof typeof TRASH_STATS] ?? TRASH_STATS.drone;
      const speed = kind === "drone" ? 118 + t * 40 : kind === "swarm" ? 168 + t * 30 : d[2];
      m.r = d[0]; m.hp = d[1] * scale * sectorHullMul(this.cfg.scripted ? this.sector : 0, this.time); m.speed = speed; m.dmg = d[3] * (1 + t * 1.1); m.xp = d[4]; m.fireCd = kind === "walker" || kind === "crawler" ? 0.5 + Math.random() * 0.9 : d[5];
      if (kind === "charger") m.special = 1.5 + Math.random() * 2;
      if (kind === "shielder") { m.shieldMax = 50 * scale; m.shieldHp = m.shieldMax; }
      const eliteChance = randomEliteChance(this.sector, t);
      if (!kindOverride && kind !== "swarm" && this.aliveElites < (this.sector === 0 ? 1 : 4) && Math.random() < eliteChance) {
        m.elite = ELITE_MODS[Math.floor(Math.random() * ELITE_MODS.length)]!;
        m.hp *= 3.2; m.r *= 1.25; m.xp *= 5; m.dmg *= 1.25;
        if (m.elite === "swift") m.speed *= 1.6;
      }
    }
    m.hp *= this.cfg.enemyHp;
    m.dmg *= this.cfg.enemyDmg;
    m.speed *= this.cfg.enemySpeed;
    m.shieldMax *= this.cfg.enemyHp;
    m.shieldHp = m.shieldMax;
    m.maxHp = m.hp;
    m.alive = true;
    m.vx = 0;
    m.vy = 0;
    m.kx = 0;
    m.ky = 0;
    m.volley = Math.random() < 0.5 ? 1 : 0;
    m.flash = 0;
    m.venom = 0;
    m.venomDps = 0;
    m.venomAcc = 0;
    m.touchCd = 0;
    m.baseSpeed = m.speed;
    m.telegraph = 0;
    m.dashT = 0;
    if (!boss && m.kind !== "charger") m.special = 0;
    if (m.elite) this.aliveElites += 1;
    if (this.gridLive) {
      // spawned mid bullet pass (splitters): make it findable like it was in the pool scan
      this.grid.insert(m);
      if (m.r > this.maxMobR) this.maxMobR = m.r;
    }
    return m;
  }

  private enemyShot(x: number, y: number, ang: number, sp: number, r: number, dmg: number, homing = 0, color = "#e07060") {
    const b = this.bulletSlots.take(this.bullets);
    if (!b) return;
    b.alive = true; b.x = x; b.y = y;
    b.vx = Math.cos(ang) * sp; b.vy = Math.sin(ang) * sp;
    b.r = r; b.dmg = dmg; b.life = 2.6; b.pierce = 0; b.friendly = false;
    b.homing = homing; b.explode = 0; b.color = color; b.crit = false; b.chain = 0; b.grazed = false;
  }

  private bossPhase(m: Mob) {
    const frac = m.hp / m.maxHp;
    const want = m.kind === "warden" ? (frac < 0.3 ? 2 : frac < 0.65 ? 1 : 0) : frac < 0.5 ? 1 : 0;
    if (want > m.phase) {
      m.phase = want;
      this.announce(`${m.kind.toUpperCase()} · PHASE ${want + 1}`, 1.8);
      this.spawnRing(m.x, m.y, 220, 0.6, "#ff5a4a", 5);
      this.screenFlash("#ff5a4a", 0.25);
      this.explodeFx(m.x, m.y, 90, "#ff5a4a");
      this.trauma = Math.min(1, this.trauma + 0.5);
      this.audio.bossAlert();
      for (let i = 0; i < 16; i++) this.enemyShot(m.x, m.y, (i / 16) * Math.PI * 2, 200, 6, m.dmg * 0.6);
      if (m.kind === "warden") for (let i = 0; i < 2 + want; i++) this.spawnMob(false, "shielder", { x: m.x + (i - 1) * 70, y: m.y + 80 });
      if (m.kind === "ace") m.baseSpeed *= 1.2;
    }
  }

  private spawnHazard(x: number, y: number, r: number, delay: number, dmg: number, color: string) {
    const h = this.hazards.find((q) => !q.alive);
    if (!h) return;
    h.alive = true; h.x = x; h.y = y; h.r = r; h.t = delay; h.max = delay; h.dmg = dmg; h.color = color;
  }

  private updateHazards(dt: number) {
    const cfg = SECTORS[this.sector]!;
    if (cfg.hazard > 0) {
      this.hazardT -= dt;
      if (this.hazardT <= 0) {
        this.hazardT = cfg.hazard * (0.7 + Math.random() * 0.6);
        const n = this.sector === 2 ? 3 : 1;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const d = i === 0 ? Math.random() * 90 : 120 + Math.random() * 200;
          this.spawnHazard(this.px + Math.cos(a) * d + this.pvx * 0.6, this.py + Math.sin(a) * d + this.pvy * 0.6,
            this.sector === 2 ? 80 : 70, 1.15, 14 + this.sector * 5, this.sector === 2 ? "#ff7a4a" : "#8fd0ff");
        }
      }
    }
    for (const h of this.hazards) {
      if (!h.alive) continue;
      h.t -= dt;
      if (h.t <= 0) {
        h.alive = false;
        this.spawnRing(h.x, h.y, h.r, 0.35, h.color, 5);
        this.explodeFx(h.x, h.y, h.r, h.color);
        this.audio.explode();
        this.trauma = Math.min(1, this.trauma + 0.2);
        this.hurtCircle(h.x, h.y, h.r, h.dmg * 1.5, false);
        if (Math.hypot(this.px - h.x, this.py - h.y) < h.r + 12) this.damagePlayer(h.dmg);
      }
    }
  }

  private updateUplink(dt: number) {
    const u = this.uplink;
    if (!u.active && this.uplinkIdx < UPLINK_TIMES.length && this.time >= UPLINK_TIMES[this.uplinkIdx]!) {
      this.uplinkIdx += 1;
      const a = Math.random() * Math.PI * 2;
      u.active = true;
      u.x = Math.max(120, Math.min(WORLD - 120, this.px + Math.cos(a) * 420));
      u.y = Math.max(120, Math.min(WORLD - 120, this.py + Math.sin(a) * 420));
      u.progress = 0;
      u.need = 6 + this.uplinkIdx;
      u.timeLeft = 32;
      this.announce("UPLINK DETECTED · HOLD THE ZONE", 2.4);
      this.audio.level();
    }
    if (!u.active) return;
    u.timeLeft -= dt;
    if (Math.hypot(this.px - u.x, this.py - u.y) < u.r) u.progress += dt;
    if (u.progress >= u.need) {
      u.active = false;
      this.uplinksWon += 1;
      this.announce("UPLINK SECURED", 2);
      this.spawnRing(u.x, u.y, 180, 0.6, "#7ae0a0", 5);
      this.drop("chest", u.x, u.y, 1, this.uplinksWon >= 3 ? "legendary" : "epic");
      this.drop("credit", u.x + 18, u.y, 50 + 25 * this.uplinksWon);
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.25);
      this.hurtCircle(u.x, u.y, 260, 60 + this.time * 0.6, true);
    } else if (u.timeLeft <= 0) {
      u.active = false;
      this.announce("UPLINK LOST", 1.6);
    }
  }

  private updateMobs(dt: number, _ax: number, _ay: number) {
    this.rebuildBuckets();
    const grid = this.grid;
    for (const m of this.mobs) {
      if (!m.alive) continue;
      m.flash = Math.max(0, m.flash - dt * 1.7);
      m.touchCd = Math.max(0, m.touchCd - dt);
      if (m.venom > 0) {
        m.venom -= dt;
        m.venomAcc -= dt;
        if (m.venomAcc <= 0) {
          m.venomAcc = 0.4;
          this.hurtMob(m, m.venomDps * 0.4, 0, false, true, "dot");
          if (!m.alive) continue;
        }
      }
      m.fireCd = Math.max(0, m.fireCd - dt);
      let dx = this.px - m.x;
      let dy = this.py - m.y;
      const dist = Math.hypot(dx, dy) || 1;
      dx /= dist;
      dy /= dist;

      // left far behind: rejoin the hunt from a screen edge instead of trailing out of sight
      if (!m.boss && !seenIn(this.view, m.x, m.y, 340)) {
        const e = entryPoint(this.view, Math.random() * Math.PI * 2, 60, WORLD);
        m.x = e.x;
        m.y = e.y;
        continue;
      }
      const onScreen = seenIn(this.view, m.x, m.y, 10);

      if (m.boss) {
        m.special -= dt;
        m.armor = Math.min(m.maxHp * 0.06, m.armor + (m.maxHp / BOSS_MIN_FIGHT) * dt);
      }
      // a boss never lets the player simply outrun it
      let chaseSpeed = m.boss && !onScreen ? Math.max(m.speed, 330) : m.speed;

      if (m.kind === "titan") {
        if (m.telegraph > 0) {
          const was = m.telegraph;
          m.telegraph = Math.max(0, m.telegraph - dt);
          chaseSpeed = 0;
          if (was > 0 && m.telegraph === 0) {
            this.audio.slam();
            this.hitstop = 0.05;
            this.trauma = Math.min(1, this.trauma + 0.5);
            this.spawnRing(m.x, m.y, 200, 0.5, "#c45c4a", 5);
            // the slam throws a ring of shrapnel: pick a gap, or dash through it
            const shards = m.phase > 0 ? 18 : 12;
            const turn = Math.random() * Math.PI;
            for (let i = 0; i < shards; i++) this.enemyShot(m.x, m.y, turn + (i / shards) * Math.PI * 2, 190, 6, m.dmg * 0.5, 0, "#ff8a5a");
            const pdx = this.px - m.x;
            const pdy = this.py - m.y;
            const pd = Math.hypot(pdx, pdy);
            if (pd < 200 && this.invuln <= 0) {
              this.damagePlayer(m.dmg * 1.6);
              if (pd > 1) {
                this.px += (pdx / pd) * 60;
                this.py += (pdy / pd) * 60;
              }
            }
            m.special = 4 + Math.random() * 2.4;
          }
        } else if (m.special <= 0) {
          m.telegraph = TITAN_TELEGRAPH;
          m.special = 999;
          this.spawnRing(m.x, m.y, 200, TITAN_TELEGRAPH, "#c45c4a", 2);
        }
      } else if (m.kind === "ace") {
        if (m.dashT > 0) {
          m.dashT = Math.max(0, m.dashT - dt);
          if (m.dashT === 0) {
            m.speed = m.baseSpeed;
            m.special = 2.6 + Math.random() * 1.6;
          }
        } else if (m.special <= 0) {
          m.dashT = ACE_DASH_TIME;
          m.dashDX = dx;
          m.dashDY = dy;
          m.speed = m.baseSpeed * 3.2;
          m.special = 999;
          this.burst(m.x, m.y, 6, "#c4453a");
          if (m.phase > 0) {
            for (let i = 0; i < 2; i++) this.spawnMob(false, "swarm", { x: m.x, y: m.y });
          }
        }
      } else if (m.kind === "warden") {
        chaseSpeed = dist > 260 ? chaseSpeed : 0;
        m.aimX += dt * (0.9 + m.phase * 0.5);
        if (m.fireCd <= 0) {
          m.fireCd = m.phase === 2 ? 0.16 : 0.24;
          const arms = 2 + m.phase;
          for (let i = 0; i < arms; i++) this.enemyShot(m.x, m.y, m.aimX + (i / arms) * Math.PI * 2, 170, 6, m.dmg * 0.55, 0, "#ff9a5a");
        }
        if (m.special <= 0) {
          m.special = 5 - m.phase;
          for (let i = 0; i < 3 + m.phase * 2; i++) {
            this.spawnHazard(this.px + (Math.random() - 0.5) * 260, this.py + (Math.random() - 0.5) * 260, 64, 1.1, 18, "#ff5a4a");
          }
        }
      } else if (m.kind === "charger") {
        m.special -= dt;
        if (m.dashT > 0) {
          m.dashT = Math.max(0, m.dashT - dt);
          if (m.dashT === 0) { m.speed = m.baseSpeed; m.special = 2.4 + Math.random() * 1.5; }
        } else if (m.telegraph > 0) {
          chaseSpeed = 0;
          m.telegraph = Math.max(0, m.telegraph - dt);
          if (m.telegraph === 0) {
            m.dashT = 0.5; m.dashDX = m.aimX; m.dashDY = m.aimY; m.speed = m.baseSpeed * 5.2;
          }
        } else if (m.special <= 0 && dist < 420 && onScreen) {
          m.telegraph = 0.6; m.aimX = dx; m.aimY = dy; m.special = 999;
        }
      } else if (m.kind === "sniper") {
        if (dist < 300) chaseSpeed = -m.speed * 0.8;
        else if (dist < 420) chaseSpeed = 0;
        if (m.telegraph > 0) {
          m.telegraph = Math.max(0, m.telegraph - dt);
          if (m.telegraph === 0) {
            this.enemyShot(m.x, m.y, Math.atan2(m.aimY, m.aimX), 640, 5, m.dmg * 1.4, 0, "#ff4a6a");
            m.fireCd = 2.8;
          } else { m.aimX = dx; m.aimY = dy; }
        } else if (m.fireCd <= 0 && dist < 640 && onScreen) {
          m.telegraph = 0.85; m.aimX = dx; m.aimY = dy;
        }
      } else if (m.kind === "shielder") {
        if (m.shieldHp < m.shieldMax) m.shieldHp = Math.min(m.shieldMax, m.shieldHp + dt * m.shieldMax * 0.12);
      }
      if (m.elite === "regen") m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.035 * dt);
      if (m.boss) this.bossPhase(m);
      if (m.kind === "titan" && m.phase > 0 && m.telegraph === 0 && m.special > 2.2) m.special = 2.2;

      let sx = 0;
      let sy = 0;
      const cx = Math.floor(m.x / CELL);
      const cy = Math.floor(m.y / CELL);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const list = grid.at(cx + ox, cy + oy);
          if (!list) continue;
          for (const o of list) {
            if (o === m) continue;
            const ddx = m.x - o.x;
            const ddy = m.y - o.y;
            const d2 = ddx * ddx + ddy * ddy;
            const min = m.r + o.r;
            if (d2 < min * min && d2 > 0.01) {
              const d = Math.sqrt(d2);
              sx += (ddx / d) * (min - d);
              sy += (ddy / d) * (min - d);
            }
          }
        }
      }
      if (m.dashT > 0) {
        m.vx = m.dashDX * m.speed;
        m.vy = m.dashDY * m.speed;
      } else {
        chaseSpeed *= this.paceFor(m);
        m.vx = dx * chaseSpeed + sx * 18;
        m.vy = dy * chaseSpeed + sy * 18;
      }
      m.x += (m.vx + m.kx) * dt;
      m.y += (m.vy + m.ky) * dt;
      const kd = Math.exp(-11 * dt);
      m.kx *= kd;
      m.ky *= kd;
      const wrecks = this.wreckGrid.near(m.x, m.y);
      for (let wi = 0; wi < wrecks.length; wi++) {
        const w = wrecks[wi]!;
        const wx = m.x - w.x;
        const wy = m.y - w.y;
        const min = m.r + w.r;
        if (wx > min || wx < -min || wy > min || wy < -min) continue;
        const wd = Math.hypot(wx, wy);
        if (wd < min && wd > 0.001) {
          m.x += (wx / wd) * (min - wd);
          m.y += (wy / wd) * (min - wd);
        }
      }
      if (dist < m.r + 16 && m.touchCd <= 0 && this.invuln <= 0) {
        this.damagePlayer(m.dmg);
        m.touchCd = 0.55;
      }
      if (m.fireCd <= 0 && (m.kind === "walker" || m.kind === "crawler" || m.kind === "titan" || m.kind === "ace") && dist < 620 && onScreen) {
        m.fireCd = m.boss ? 1.05 : m.kind === "crawler" ? 2.2 : 1.7;
        // later sectors fire fans: three lanes of shots, two gaps to fly through
        const fan = m.boss || this.sector === 0 ? 1 : 3;
        for (let k = 0; k < fan; k++) {
          const b = this.bulletSlots.take(this.bullets);
          if (!b) break;
          b.alive = true;
          b.x = m.x;
          b.y = m.y;
          const sp = m.boss ? 280 : 225;
          // every other shot leads the player, so a straight line is not safe but a juke is
          const lead = m.volley % 2 ? (dist / sp) * 0.85 : 0;
          const shotAng = Math.atan2(this.py + this.pvy * lead - m.y, this.px + this.pvx * lead - m.x) + (k - (fan - 1) / 2) * 0.3;
          b.vx = Math.cos(shotAng) * sp;
          b.vy = Math.sin(shotAng) * sp;
          b.r = m.boss ? 7 : 6;
          b.dmg = m.dmg * 0.7;
          b.life = 2.2;
          b.pierce = 0;
          b.friendly = false;
          b.grazed = false;
          b.homing = m.kind === "ace" ? 1.6 : 0;
          b.explode = 0;
          b.color = "#ff6a50";
        }
        m.volley++;
      }
    }
  }

  private updateBullets(dt: number) {
    this.rebuildBuckets();
    this.gridLive = true;
    // Homing shots all steer at the enemy nearest the player: find it once per step
    // (and again only if it dies), not once per shot.
    let homeOn: Mob | null | undefined;
    for (const b of this.bullets) {
      if (!b.alive) continue;
      if (b.homing > 0 && b.friendly) {
        if (homeOn === undefined || (homeOn && !homeOn.alive)) homeOn = this.nearestMob();
        const n = homeOn;
        if (n) {
          const dx = n.x - b.x;
          const dy = n.y - b.y;
          const d = Math.hypot(dx, dy) || 1;
          b.vx += (dx / d) * b.homing * 180 * dt;
          b.vy += (dy / d) * b.homing * 180 * dt;
        }
      } else if (b.homing > 0 && !b.friendly) {
        const dx = this.px - b.x;
        const dy = this.py - b.y;
        const d = Math.hypot(dx, dy) || 1;
        b.vx += (dx / d) * b.homing * 90 * dt;
        b.vy += (dy / d) * b.homing * 90 * dt;
      }
      if (b.ret > 0 && b.life < b.ret) {
        const dx = this.px - b.x;
        const dy = this.py - b.y;
        const d = Math.hypot(dx, dy) || 1;
        const sp = Math.max(420, Math.hypot(b.vx, b.vy));
        b.vx = (dx / d) * sp;
        b.vy = (dy / d) * sp;
        if (d < 24) b.life = 0;
      }
      // swept hit test runs over the whole path travelled this step (see shots.ts)
      const x0 = b.launch ? b.ox : b.x;
      const y0 = b.launch ? b.oy : b.y;
      b.launch = false;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.friendly && b.ret <= 0 && !seenIn(this.view, b.x, b.y, 24)) {
        b.alive = false;
        continue;
      }
      if (b.life <= 0) {
        if (b.friendly && b.explode > 0) {
          this.hurtCircle(b.x, b.y, b.explode, b.dmg * 0.6, false);
          this.maybeCrater(b.x, b.y, b.explode, b.dmg);
          this.audio.explode();
        }
        b.alive = false;
          b.ret = 0;
        continue;
      }
      if (b.friendly) {
        const cx = Math.floor(b.x / CELL);
        const cy = Math.floor(b.y / CELL);
        let hit = false;
        for (let ox = -1; ox <= 1 && !hit; ox++) {
          for (let oy = -1; oy <= 1 && !hit; oy++) {
            const list = this.grid.at(cx + ox, cy + oy);
            if (!list) continue;
            for (const m of list) {
          if (!m.alive) continue;
          if (segmentHitsCircle(x0, y0, b.x, b.y, m.x, m.y, m.r + b.r)) {
            if (!m.boss) {
              // light hulls get shoved by the shot, heavy ones barely move
              const push = (b.crit ? 190 : 110) * Math.min(1, 14 / m.r) / (Math.hypot(b.vx, b.vy) || 1);
              m.kx = b.vx * push;
              m.ky = b.vy * push;
            }
            this.hurtMob(m, b.dmg, b.explode, b.crit);
            if (b.explode > 0) this.maybeCrater(b.x, b.y, b.explode, b.dmg);
            if (b.chain > 0) {
              const next = this.nearestMobExcept(m, b.x, b.y, 260);
              b.chain -= 1;
              if (next) {
                const ddx = next.x - b.x;
                const ddy = next.y - b.y;
                const dd = Math.hypot(ddx, ddy) || 1;
                const spd = Math.hypot(b.vx, b.vy);
                b.vx = (ddx / dd) * spd;
                b.vy = (ddy / dd) * spd;
              } else {
                b.alive = false;
          b.ret = 0;
              }
              hit = true;
              break;
            }
            b.pierce -= 1;
            if (b.pierce < 0) {
              b.alive = false;
          b.ret = 0;
              hit = true;
              break;
            }
          }
            }
          }
        }
      } else if (this.invuln <= 0) {
        const dx = this.px - b.x;
        const dy = this.py - b.y;
        if (dx * dx + dy * dy < (16 + b.r) * (16 + b.r)) {
          if (this.aegisT > 0 && aegisBlocks(this.aegisAng, b.vx, b.vy)) {
            this.burst(b.x, b.y, 2, "#e8d2a8");
          } else {
            this.damagePlayer(b.dmg);
          }
          b.alive = false;
          b.ret = 0;
        } else if (!b.grazed && isGraze(Math.hypot(dx, dy), 16 + b.r)) {
          b.grazed = true;
          this.graze(b.x, b.y);
        }
      }
    }
    this.gridLive = false;
  }

  /** Near miss: charge, spark and a tick, and the combo stays alive. */
  private graze(x: number, y: number) {
    this.grazes += 1;
    if (this.comboCount > 0) this.comboTimer = COMBO_WINDOW;
    this.addCharge(GRAZE_CHARGE);
    this.burst((x + this.px) / 2, (y + this.py) / 2, 3, "#fff3c4");
    this.audio.graze();
  }

  private addCharge(n: number) {
    if (this.overdriveT <= 0) this.odCharge += n;
    if (this.odCharge < overdriveNeed(this.sector)) return;
    this.odCharge = 0;
    this.overdriveT = OVERDRIVE.time;
    buzz("overdrive");
    this.audio.overdrive();
    this.announce("OVERDRIVE", 1.1);
    this.spawnRing(this.px, this.py, 120, 0.5, "#ffd166", 5);
    this.screenFlash("#ffd166", 0.18);
  }

  private registerCombo() {
    this.comboCount += 1;
    this.comboTimer = COMBO_WINDOW;
    if ((this.perks.momentum ?? 0) > 0) this.momentumT = 1.4;
    if ((this.perks.echo ?? 0) > 0 && Math.random() < 0.12 * (this.perks.echo ?? 0)) {
      const n = this.nearestMob();
      if (n) this.hurtCircle(n.x, n.y, 42, (this.base?.dmg ?? 8) * 0.8, true);
    }
    this.addCharge(1);
  }

  private hurtMob(m: Mob, dmg: number, explode: number, crit = false, quiet = false, tag = "") {
    dmg *= m.boss ? 1 + 0.15 * (this.perks.thermal ?? 0) : 1;
    if (m.elite === "armored") dmg *= 0.55;
    if (m.shieldHp > 0) {
      const absorbed = Math.min(m.shieldHp, dmg * 0.8);
      m.shieldHp -= absorbed;
      dmg -= absorbed;
      if (m.shieldHp <= 0) { this.spawnRing(m.x, m.y, m.r + 18, 0.3, "#8fd0ff", 3); m.shieldHp = -m.shieldMax * 0.6; }
    }
    if (m.boss) {
      // a stacked build still wins faster, but no build deletes a boss before it has attacked
      const full = Math.min(dmg, m.armor);
      m.armor -= full;
      dmg = full + (dmg - full) * 0.2;
    }
    m.hp -= dmg;
    m.flash = 0.16;
    if (this.mechId === "serpent" && tag !== "dot" && dmg > 0) {
      m.venom = ABILITY.serpent.venom;
      m.venomDps = Math.max(m.venomDps, (this.base?.dmg ?? dmg) * ABILITY.serpent.venomFrac);
      m.venomAcc = Math.min(m.venomAcc || 0.4, 0.4);
    }
    if (this.mechId === "storm" && tag === "" && dmg > 0) {
      this.capHits += 1;
      if (this.capHits % ABILITY.storm.every === 0) {
        this.hp = Math.min(this.maxHp, this.hp + ABILITY.storm.chainHeal);
        const next = this.nearestMobExcept(m, m.x, m.y, ABILITY.storm.chainR);
        if (next) this.hurtMob(next, dmg * ABILITY.storm.chainFrac, 0, false, true, "chain");
      }
    }
    if (!quiet) this.burst(m.x, m.y, m.boss ? 10 : 4, m.boss ? "#e8a070" : "#d8d0c4");
    this.spawnFloat(m.x, m.y, Math.round(dmg).toString(), crit ? "#ffd166" : quiet ? "#e8a070" : "#e8e0c8", crit);
    if (crit && this.evo.has("nova")) {
      this.spawnRing(m.x, m.y, 64, 0.25, "#ffd166", 3);
      this.novaQueue.push(m.x, m.y, dmg * 0.7, 64);
    }
    if (m.hp <= 0) this.killMob(m, explode, dmg);
    else if (!quiet) {
      if (this.crowd && this.hitSfxT > 0) {
        /* crowded fights keep one hit voice, not a new graph node every bullet */
      } else {
        this.audio.hit();
        if (this.crowd) this.hitSfxT = 0.09;
      }
    }
  }

  private novaQueue: number[] = [];

  private killMob(m: Mob, explode: number, dmg: number) {
    if (!m.alive) return;
    m.alive = false;
    if (!m.boss) this.aliveTrash = Math.max(0, this.aliveTrash - 1);
    if (m.elite) this.aliveElites = Math.max(0, this.aliveElites - 1);
    this.kills += 1;
    if (this.mechId === "scythe") this.tempoT = ABILITY.scythe.tempo;
    this.registerCombo();
    this.audio.death();
    this.dropFrom(m);
    const vamp = this.perks.vampire ?? 0;
    if (vamp > 0) {
      const k = this.evo.has("bloodline") ? 2 : 1;
      this.hp = Math.min(this.maxHp, this.hp + 1.6 * vamp * k * (m.boss ? 6 : 1));
      if (k === 2 && Math.random() < 0.06) this.drop("hp", m.x, m.y + 8, 10);
    }
    if (explode > 0) this.novaQueue.push(m.x, m.y, dmg * 0.6, explode);
    if (m.elite) {
      if (Math.random() < 0.1) this.drop("chest", m.x, m.y, 1);
      this.drop("credit", m.x + 10, m.y, 12);
      if (m.elite === "volatile") this.spawnHazard(m.x, m.y, 90, 0.6, m.dmg, "#ff7a4a");
      if (m.elite === "splitter") for (let i = 0; i < 4; i++) this.spawnMob(false, "swarm", { x: m.x + (i - 1.5) * 16, y: m.y });
    }
    if (m.boss) {
      this.bossKills += 1;
      this.trauma = Math.min(1, this.trauma + 0.55);
      this.hitstop = 0.07;
      this.spawnRing(m.x, m.y, 100, 0.65, "#ff8a5c", 4);
      this.explodeFx(m.x, m.y, 120, "#ff8a5c");
      this.audio.explodeBig();
      buzz("bossDown");
      this.screenFlash("#fff1dc", 0.35);
      this.announce(`${m.kind.toUpperCase()} DOWN`, 2);
      this.drop("chest", m.x, m.y, 1, Math.random() < 0.45 || m.kind === "warden" ? "legendary" : "epic");
      this.drop("key", m.x + 16, m.y, 1);
      this.drop("credit", m.x - 16, m.y, m.kind === "warden" ? 120 : 40);
      this.drop("hp", m.x, m.y + 18, 40);
      for (const q of this.picks) if (q.alive && q.kind === "xp") { this.xp += q.value; q.alive = false; }
    } else {
      // a kill that takes several hulls at once lands harder than one
      this.killBurst = Math.min(6, this.killBurst + 1);
      if (m.elite || this.killBurst >= 4) {
        this.hitstop = Math.max(this.hitstop, m.elite ? 0.05 : 0.03);
        this.trauma = Math.min(1, this.trauma + (m.elite ? 0.3 : 0.16));
        this.killBurst = 0;
      }
      this.spawnRing(m.x, m.y, m.elite ? 50 : 28, 0.32, m.elite ? "#ffd166" : "#d8d0c4", 2);
      this.explodeFx(m.x, m.y, m.r * 2.8, m.elite ? "#ffd166" : enemyBlast(m.kind));
    }
    this.addScorch(m.x, m.y, m.r * (m.boss ? 3.2 : 1.7));
    // boss modes: the last boss falling wins at once (before any level-up prompt)
    if (m.boss && this.cfg.endWhenBossesDown && this.bossQueue >= this.cfg.bosses.length && this.bossKills >= this.cfg.bosses.length) {
      this.finish(true);
      return;
    }
    this.checkLevel();
  }

  /** Burn marks stay on the floor, so the ground shows where the fight has been. */
  private addScorch(x: number, y: number, r: number) {
    const s = { x, y, r, a: 1 };
    if (this.scorch.length < 90) this.scorch.push(s);
    else this.scorch[this.scorchIdx++ % 90] = s;
  }

  private flushNova() {
    // queued area hits are resolved after the bullet loop to avoid recursive chain explosions
    let guard = 0;
    while (this.novaQueue.length && guard++ < 40) {
      const q = this.novaQueue.splice(0, 4);
      const [x, y, d, r] = q as [number, number, number, number];
      this.hurtCircle(x, y, r, d, false);
    }
    this.novaQueue.length = 0;
  }

  private hurtCircle(x: number, y: number, r: number, dmg: number, flash: boolean) {
    const hit = (m: Mob) => {
      if (!m.alive) return;
      const dx = m.x - x;
      const dy = m.y - y;
      if (dx * dx + dy * dy < (r + m.r) * (r + m.r)) this.hurtMob(m, dmg, 0, false, true);
    };
    // inside the bullet pass the grid is current: only look at nearby squares
    if (this.gridLive) this.grid.forEachNear(x, y, r + this.maxMobR, hit);
    else for (const m of this.mobs) hit(m);
    if (flash) this.burst(x, y, 18, "#e8e0c8");
  }

  private dropFrom(m: Mob) {
    const salvage = this.perks.salvage ?? 0;
    this.drop("xp", m.x, m.y, m.xp);
    if (Math.random() < 0.04) this.drop("hp", m.x + 8, m.y, 18);
    if (Math.random() < 0.03 + 0.015 * salvage) {
      this.drop("credit", m.x - 8, m.y, 8 + Math.floor(Math.random() * 12) + 3 * salvage);
    }
    if (Math.random() < 0.012) this.drop("key", m.x, m.y + 10, 1);
  }

  private drop(kind: Pick["kind"], x: number, y: number, value: number, floor?: Pick["floor"]) {
    const p = this.pickSlots.take(this.picks);
    if (!p && kind === "xp") {
      // pool full: fold into the farthest gem so XP is never lost
      let far: Pick | null = null;
      let fd = -1;
      for (const q of this.picks) {
        if (q.kind !== "xp") continue;
        const d = (q.x - this.px) ** 2 + (q.y - this.py) ** 2;
        if (d > fd) { fd = d; far = q; }
      }
      if (far) far.value += value;
      return;
    }
    if (!p) return;
    p.alive = true;
    p.kind = kind;
    p.x = x;
    p.y = y;
    p.r = kind === "chest" ? 14 : 9;
    p.value = value;
    p.floor = floor;
  }

  private updatePicks(dt: number, magnet: number) {
    for (const p of this.picks) {
      if (!p.alive) continue;
      const dx = this.px - p.x;
      const dy = this.py - p.y;
      const d = Math.hypot(dx, dy);
      // gems come from further away until the first few upgrades are in
      const grab = p.kind === "xp" ? magnet * (this.level < 4 ? 3 : 1) : 42;
      if (d < grab && d > 1) {
        p.x += (dx / d) * 280 * dt * (grab / Math.max(40, d));
        p.y += (dy / d) * 280 * dt * (grab / Math.max(40, d));
      }
      if (d < 22) {
        p.alive = false;
        this.audio.pickup(p.kind);
        if (p.kind === "xp") {
          this.xp += p.value;
          this.checkLevel();
        } else if (p.kind === "hp") this.hp = Math.min(this.maxHp, this.hp + p.value);
        else if (p.kind === "key") this.keysGot += p.value;
        else if (p.kind === "credit") this.creditsGot += p.value;
        else if (p.kind === "chest") {
          const item = rollGear(Math.random, p.floor);
          this.loot.push(item);
        }
      }
    }
  }

  private checkLevel() {
    if (this.leveling || this.over) return;
    const next = xpForLevel(this.level);
    if (this.xp >= next && this.level < 24) {
      this.xp -= next;
      this.level += 1;
      this.audio.level();
      this.leveling = true;
      buzz("level");
      this.offered = this.rollPerks();
      this.hooks.onLevelUp(this.offered, { ...this.perks });
      this.pushHud();
    }
  }

  private rollPerks(): PerkId[] {
    const pool = PERKS.filter((p) => (this.perks[p.id] ?? 0) < p.max);
    const out: PerkId[] = [];
    const copy = [...pool];
    while (out.length < 3 && copy.length) {
      const i = Math.floor(Math.random() * copy.length);
      out.push(copy[i]!.id);
      copy.splice(i, 1);
    }
    // once a run leans toward an evolution, its missing half shows up more often
    const wanted = EVOLUTIONS.flatMap((e) =>
      Object.keys(e.need).some((k) => (this.perks[k] ?? 0) > 0)
        ? (Object.entries(e.need) as [PerkId, number][]).filter(([k, n]) => (this.perks[k] ?? 0) < n).map(([k]) => k)
        : [],
    ).filter((k) => !out.includes(k));
    if (wanted.length && out.length === 3 && Math.random() < 0.45) {
      out[2] = wanted[Math.floor(Math.random() * wanted.length)]!;
    }
    return out;
  }

  private damagePlayer(raw: number) {
    if (this.invuln > 0 || this.godMode) return;
    let dmg = Math.max(0.5, raw - 1.4 * (this.perks.barrier ?? 0));
    if (this.shield > 0) dmg *= 0.2;
    const bulwark = this.mechId === "dune" && this.bulwarkReady;
    const slip = this.mechId === "kite" && this.kiteFast;
    const net = this.mechId === "storm" && this.zones.some((z) => z.alive && z.kind === "net");
    dmg *= incomingDamageMul(this.mechId, { bulwark, brace: this.braceT > 0, ward: this.wardT > 0, slip, net });
    dmg *= this.cfg.scripted || this.sector === 0 ? sectorIncomingMul(this.sector, this.time) : 1;
    if (this.squadOrder === "regroup") dmg *= SQUAD.guardMul;
    if (slip && this.kiteBufferReady) {
      dmg = Math.max(0, dmg - ABILITY.kite.buffer);
      this.kiteBufferReady = false;
      this.kiteBufferT = ABILITY.kite.bufferCd;
    }
    if (this.mechId === "storm" && this.stormCoil > 0 && dmg > 0) {
      const absorbed = Math.min(this.stormCoil, dmg);
      this.stormCoil -= absorbed;
      dmg -= absorbed;
    }
    if (bulwark) {
      this.bulwarkReady = false;
      this.bulwarkT = ABILITY.dune.bulwarkCd;
    }
    this.sinceHit = 0;
    this.odCharge *= OVERDRIVE.hitKeep;
    this.comboCount = Math.floor(this.comboCount / 2);
    buzz("hurt");
    this.hp -= dmg;
    if (this.mechId === "kiln" && dmg > 0) this.hurtCircle(this.px, this.py, ABILITY.kiln.thornR, dmg * ABILITY.kiln.thornFrac, false);
    this.invuln = 0.45;
    this.trauma = Math.min(1, this.trauma + 0.4);
    this.audio.hurt();
    this.hurtT = 0.35;
    this.burst(this.px, this.py, 10, "#ff6a5c");
    this.spawnFloat(this.px, this.py, `-${Math.round(dmg)}`, "#ff6a5c");
    if (this.hp <= 0) this.hp = 0;
  }

  private allocFx(): Fx | null {
    // ring allocator over the active part of the pool; bounded scan keeps it O(1)-ish when saturated
    const n = PROFILES[this.quality].maxFx;
    for (let i = 0; i < 48; i++) {
      const idx = (this.fxCursor + i) % n;
      const p = this.fx[idx]!;
      if (!p.alive) {
        this.fxCursor = (idx + 1) % n;
        return p;
      }
    }
    this.fxCursor = (this.fxCursor + 48) % n;
    return null;
  }

  /** Hit sparks: velocity-stretched streaks plus a few glowing embers. */
  private burst(x: number, y: number, n: number, color: string) {
    const crowdMul = this.crowd ? 0.35 : 1;
    const count = Math.max(1, Math.round(n * PROFILES[this.quality].sparkMul * crowdMul));
    for (let i = 0; i < count; i++) {
      const p = this.allocFx();
      if (!p) return;
      const a = Math.random() * Math.PI * 2;
      const sp = 60 + Math.random() * 220;
      p.alive = true;
      p.kind = i % 4 === 3 ? 1 : 0;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(a) * sp;
      p.vy = Math.sin(a) * sp;
      p.life = p.kind === 1 ? 0.5 + Math.random() * 0.4 : 0.18 + Math.random() * 0.25;
      p.max = p.life;
      p.size = p.kind === 1 ? 2 + Math.random() * 2 : 1.2 + Math.random() * 1.4;
      p.color = color;
    }
  }

  /** Death/explosion: flash light, sparks, tumbling debris and (HIGH) smoke. */
  private explodeFx(x: number, y: number, size: number, color: string) {
    const prof = PROFILES[this.quality];
    this.burst(x, y, 6 + size * 0.5, color);
    const debris = Math.round((2 + size * 0.15) * prof.sparkMul * (this.crowd ? 0.45 : 1));
    for (let i = 0; i < debris; i++) {
      const p = this.allocFx();
      if (!p) break;
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 140;
      p.alive = true; p.kind = 3; p.x = x; p.y = y;
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp;
      p.rot = Math.random() * 6; p.vr = (Math.random() - 0.5) * 14;
      p.life = 0.5 + Math.random() * 0.5; p.max = p.life;
      p.size = 2 + Math.random() * 3; p.color = "#4a4440";
    }
    if (prof.smoke && !this.crowd) {
      for (let i = 0; i < 2 + size * 0.08; i++) {
        const p = this.allocFx();
        if (!p) break;
        p.alive = true; p.kind = 2;
        p.x = x + (Math.random() - 0.5) * size * 0.5; p.y = y + (Math.random() - 0.5) * size * 0.5;
        p.vx = (Math.random() - 0.5) * 30; p.vy = (Math.random() - 0.5) * 30 - 10;
        p.life = 0.7 + Math.random() * 0.6; p.max = p.life;
        p.size = size * (0.5 + Math.random() * 0.4); p.color = "#2a2826";
      }
    }
    // flash light ember (big, short) feeds bloom
    const f = this.allocFx();
    if (f) {
      f.alive = true; f.kind = 1; f.x = x; f.y = y; f.vx = 0; f.vy = 0;
      f.life = 0.14; f.max = 0.14; f.size = size * 0.9; f.color = color;
    }
  }

  private screenFlash(color: string, t: number) {
    if (this.reduced) return;
    this.flashColor = color;
    this.flashT = Math.min(0.12, Math.max(this.flashT, t * 0.35));
  }

  private updateFx(dt: number) {
    const drag = Math.exp(-3.2 * dt);
    for (const p of this.fx) {
      if (!p.alive) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind !== 2) {
        p.vx *= drag;
        p.vy *= drag;
      }
      if (p.kind === 3) p.rot += p.vr * dt;
      if (p.kind === 2) p.size += dt * 18;
      p.life -= dt;
      if (p.life <= 0) p.alive = false;
    }
    this.flashT = Math.max(0, this.flashT - dt);
    this.hurtT = Math.max(0, this.hurtT - dt);
  }

  private spawnRing(x: number, y: number, maxR: number, life: number, color: string, width = 3) {
    const r = this.rings.find((q) => !q.alive);
    if (!r) return;
    r.alive = true;
    r.x = x;
    r.y = y;
    r.r = maxR * 0.15;
    r.maxR = maxR;
    r.life = life;
    r.max = life;
    r.color = color;
    r.width = width;
  }

  private updateRings(dt: number) {
    for (const r of this.rings) {
      if (!r.alive) continue;
      r.life -= dt;
      const t = 1 - Math.max(0, r.life) / r.max;
      r.r = r.maxR * (0.15 + 0.85 * t);
      if (r.life <= 0) r.alive = false;
    }
  }

  private spawnFloat(x: number, y: number, text: string, color: string, crit = false) {
    if (this.crowd && !crit && color !== "#ff6a5c") return;
    const f = this.floats.find((q) => !q.alive);
    if (!f) return;
    f.alive = true;
    f.x = x + (Math.random() - 0.5) * 10;
    f.y = y - 12;
    f.vy = -(46 + Math.random() * 26);
    f.life = crit ? 0.85 : 0.6;
    f.max = f.life;
    f.text = text;
    f.color = color;
    f.crit = crit;
  }

  private updateFloats(dt: number) {
    for (const f of this.floats) {
      if (!f.alive) continue;
      f.y += f.vy * dt;
      f.vy *= 1 - dt * 1.4;
      f.life -= dt;
      if (f.life <= 0) f.alive = false;
    }
  }

  private finish(survived: boolean) {
    if (this.over) return;
    this.over = true;
    const credits = Math.round(this.cfg.rewardMult * (
      50 +
      this.kills * 2 +
      this.bosses * 90 +
      this.uplinksWon * 60 +
      this.creditsGot +
      (survived ? (this.cfg.scripted ? 220 : 60) : Math.floor(this.time * 0.4))));
    const keys = this.cfg.scripted ? this.keysGot + this.bosses + (survived ? 1 : 0) : this.keysGot;
    const result: RunResult = {
      survived,
      time: this.time,
      kills: this.kills,
      xp: this.xp,
      level: this.level,
      credits,
      keys,
      loot: this.loot,
      bosses: this.bosses,
      sector: this.sector + 1,
      uplinks: this.uplinksWon,
      evolutions: EVOLUTIONS.filter((e) => this.evo.has(e.id)).map((e) => e.name),
      mode: this.cfg.mode,
      bossKills: this.bossKills,
      hpFrac: Math.max(0, this.hp / this.maxHp),
    };
    this.result = result;
    this.leveling = false;
    this.outroT = OUTRO_TIME;
    this.hitstop = 0;
    if (survived) {
      this.announce("EXTRACTED", OUTRO_TIME + 0.4);
      this.screenFlash("#9ff0ff", 0.4);
      this.spawnRing(this.px, this.py, 220, 0.9, "#9ff0ff", 6);
      this.audio.level();
    } else {
      this.explodeFx(this.px, this.py, 200, "#ff8a5c");
      this.spawnRing(this.px, this.py, 150, 0.8, "#ff8a5c", 6);
      this.spawnRing(this.px, this.py, 280, 0.9, "#ffd166", 3);
      this.screenFlash("#ff5a4a", 0.4);
      this.trauma = 1;
      this.audio.explodeBig();
      buzz("death");
    }
    this.pushHud();
  }

  /** Effects keep running in slow motion, then the results screen takes over. */
  private stepOutro(dt: number) {
    this.outroT -= dt;
    const slow = dt * 0.55;
    this.time += slow;
    this.trauma = Math.max(0, this.trauma - dt * 1.3);
    this.announceT = Math.max(0, this.announceT - dt);
    this.updateFx(slow);
    this.updateRings(slow);
    this.updateFloats(slow);
    if (this.outroT <= 0 && this.result) {
      const r = this.result;
      this.result = null;
      this.hooks.onOver(r);
    }
  }

  private bossHud(): HudState["boss"] {
    for (const m of this.mobs) {
      if (m.alive && m.boss) return { name: BOSS_NAMES[m.kind] ?? m.kind, frac: Math.max(0, m.hp / m.maxHp), phase: m.phase + 1 };
    }
    return null;
  }

  private pushHud() {
    this.hooks.onHud({
      hp: this.hp,
      maxHp: this.maxHp,
      xp: this.xp,
      xpNext: xpForLevel(this.level),
      level: this.level,
      timeLeft: Math.max(0, this.cfg.duration - this.time),
      kills: this.kills,
      skillCd: this.skillCd,
      skillMax: this.skillMax,
      paused: this.paused,
      leveling: this.leveling,
      combo: this.comboCount,
      overdrive: this.overdriveT,
      overdriveCharge: Math.min(1, this.odCharge / overdriveNeed(this.sector)),
      boss: this.bossHud(),
      over: this.over,
      squad: this.squadOrder,
      squadHint: !this.squadUsed && this.time < SQUAD.hintFor,
    });
  }

  /** Draw the blend between the last two sim steps (see Interp), then put sim state back. */
  private draw() {
    const t = Math.max(0, Math.min(1, this.acc / STEP));
    this.renderT = t;
    const sPx = this.px, sPy = this.py, sCx = this.camX, sCy = this.camY, sAim = this.aim, sFire = this.fireAim;
    const lerp = (a: number, b: number) => a + (b - a) * t;
    const lerpAng = (a: number, b: number) => a + angleDiff(a, b) * t;
    const jump = Math.hypot(sPx - this.prevPx, sPy - this.prevPy) > 160;
    if (!jump) {
      this.px = lerp(this.prevPx, sPx);
      this.py = lerp(this.prevPy, sPy);
      this.camX = lerp(this.prevCamX, sCx);
      this.camY = lerp(this.prevCamY, sCy);
    }
    this.aim = lerpAng(this.prevAim, sAim);
    this.fireAim = lerpAng(this.prevFireAim, sFire);
    this.viewCamX = this.camX;
    this.viewCamY = this.camY;
    this.iMobs.apply(this.mobs, t);
    this.iBullets.apply(this.bullets, t);
    this.iPicks.apply(this.picks, t);
    try {
      this.drawScene();
    } finally {
      this.iMobs.restore(this.mobs);
      this.iBullets.restore(this.bullets);
      this.iPicks.restore(this.picks);
      this.px = sPx;
      this.py = sPy;
      this.camX = sCx;
      this.camY = sCy;
      this.aim = sAim;
      this.fireAim = sFire;
    }
  }

  private drawScene() {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const prof = PROFILES[this.quality];
    let sx = 0;
    let sy = 0;
    if (!this.reduced && this.trauma > 0) {
      const s = this.trauma * this.trauma;
      const tt = this.time * 60;
      // smooth, decaying shake (noise-ish) instead of white-noise jitter
      sx = (Math.sin(tt * 1.7) + Math.sin(tt * 2.9) * 0.5) * 12 * s;
      sy = (Math.cos(tt * 1.3) + Math.sin(tt * 3.7) * 0.5) * 12 * s;
    }
    const camX = this.camX + sx;
    const camY = this.camY + sy;
    // view bounds for culling
    const z = this.zoom;
    const vx0 = camX - w / 2 / z - 60;
    const vx1 = camX + w / 2 / z + 60;
    const vy0 = camY - h / 2 / z - 60;
    const vy1 = camY + h / 2 / z + 60;
    const inView = (x: number, y: number, r = 0) => x + r > vx0 && x - r < vx1 && y + r > vy0 && y - r < vy1;

    const bl = prof.bloom ? this.bloom : null;
    bl?.begin(camX, camY, z);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(z, z);
    ctx.translate(-camX, -camY);
    this.drawGround(ctx, camX, camY, w / z, h / z);
    const shadow = prof.shadows ? shadowSprite() : null;
    for (let i = 0; i < this.wrecks.length; i++) {
      const wr = this.wrecks[i]!;
      if (!inView(wr.x, wr.y, 60)) continue;
      if (shadow) ctx.drawImage(shadow.c, wr.x - wr.r * 1.35, wr.y - wr.r * 1.05, wr.r * 3, wr.r * 2.7);
      const spr = cachedSprite(`obs:${wr.kind}:${wr.seed}`, 96, (c) => drawObstacle(c, wr.kind, wr.seed));
      drawSprite(ctx, spr, wr.x, wr.y);
    }
    this.drawObjectives(ctx);
    for (const hz of this.hazards) if (hz.alive && bl) bl.light(hz.x, hz.y, hz.r * 1.1, hz.color, 0.25 + 0.5 * (1 - hz.t / hz.max));
    if (this.uplink.active && bl) bl.light(this.uplink.x, this.uplink.y, this.uplink.r * 1.4, "#7ae0a0", 0.35);
    for (const p of this.picks) {
      if (!p.alive || !inView(p.x, p.y, 20)) continue;
      const bob = Math.sin(this.time * 4 + p.x * 0.05) * 1.5;
      const spr = cachedSprite(`pick:${p.kind}`, 40, (c) => drawPickup(c, p.kind));
      drawSprite(ctx, spr, p.x, p.y + bob);
      if (bl) bl.light(p.x, p.y, p.kind === "chest" ? 40 : 16, p.kind === "chest" ? "#ffd166" : p.kind === "hp" ? "#7ae0a0" : p.kind === "credit" ? "#e8c84a" : "#7ad8f0", 0.6);
    }
    // telegraphs under enemies
    for (const m of this.mobs) {
      if (!m.alive || !(m.telegraph > 0)) continue;
      if (m.kind === "sniper" || m.kind === "charger") {
        const len = m.kind === "sniper" ? 700 : 260;
        if (m.kind === "charger") {
          // charge lane: a see-through strip that fills toward the strike, so the fight stays visible
          const hw = m.r * 0.9;
          ctx.save();
          ctx.translate(m.x, m.y);
          ctx.rotate(Math.atan2(m.aimY, m.aimX));
          ctx.fillStyle = "#ffb040";
          ctx.globalAlpha = 0.1;
          ctx.fillRect(0, -hw, len, hw * 2);
          ctx.globalAlpha = 0.26;
          ctx.fillRect(0, -hw, len * (1 - m.telegraph / 0.6), hw * 2);
          ctx.globalAlpha = 0.85;
          ctx.fillRect(0, -hw, len, 1.5);
          ctx.fillRect(0, hw - 1.5, len, 1.5);
          ctx.restore();
          ctx.globalAlpha = 1;
          continue;
        }
        ctx.globalAlpha = 0.35 + 0.5 * Math.abs(Math.sin(this.time * 20));
        ctx.strokeStyle = "#ff4a6a";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(m.x + m.aimX * len, m.y + m.aimY * len);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    let visible = 0;
    for (const m of this.mobs) if (m.alive && inView(m.x, m.y, 48)) visible++;
    this.crowd = visible >= (this.quality === "high" ? 42 : 12);
    // shadows pass — drop grunt shadows once the screen is full
    if (shadow) {
      ctx.globalAlpha = 0.8;
      for (const m of this.mobs) {
        if (!m.alive || !inView(m.x, m.y, m.r * 2)) continue;
        if (this.crowd && !m.boss) continue;
        const r = m.r * (m.boss ? 1.9 : 1.5);
        ctx.drawImage(shadow.c, m.x - r + 5, m.y - r * 0.8 + 8, r * 2, r * 1.6);
      }
      ctx.drawImage(shadow.c, this.px - 24 + 6, this.py - 18 + 10, 48, 36);
      ctx.globalAlpha = 1;
    }
    for (const m of this.mobs) {
      if (!m.alive || !inView(m.x, m.y, m.r * 2)) continue;
      if (m.elite) {
        ctx.strokeStyle = m.elite === "volatile" ? "#ff7a4a" : m.elite === "regen" ? "#7ae0a0" : m.elite === "armored" ? "#c5cdd6" : m.elite === "swift" ? "#8fd0ff" : "#d090ff";
        ctx.lineWidth = 2;
        ctx.globalAlpha = 0.6 + 0.3 * Math.sin(this.time * 6);
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r + 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
        if (bl) bl.light(m.x, m.y, m.r * 2.4, ctx.strokeStyle as string, 0.35);
      }
      if (m.shieldHp > 0) {
        ctx.fillStyle = `rgba(143,208,255,${0.08 + 0.18 * (m.shieldHp / m.shieldMax)})`;
        ctx.strokeStyle = "rgba(143,208,255,0.7)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r + 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (bl) bl.light(m.x, m.y, m.r + 20, "#8fd0ff", 0.3);
      }
      const sc = MOB_ART * (m.boss ? (m.kind === "warden" ? 1.5 : 1.35) : m.kind === "crawler" ? 1.15 : 1) * (m.elite ? 1.25 : 1) * (1 + (m.boss ? 0.25 : 0.9) * m.flash);
      const ang = Math.atan2(this.py - m.y, this.px - m.x);
      const rim = enemyRim(m.kind);
      const disc = rimDisc(rim);
      const rd = (m.r * sc + 7) * 2.1;
      ctx.drawImage(disc.c, m.x - rd / 2, m.y - rd / 2, rd, rd);
      const box = MOB_BOX[m.kind] ?? 64;
      const spr = cachedSprite(`mob:${m.kind}`, box, (c) => drawEnemyTop(c, m.kind, 0));
      drawSpriteFast(ctx, spr, m.x, m.y, ang, sc);
      if (!this.crowd || m.boss || m.elite) {
        const pip = eyePip(rim);
        const ps = m.boss ? 11 : 7;
        const ex = m.x + Math.cos(ang) * m.r * 0.55;
        const ey = m.y + Math.sin(ang) * m.r * 0.55;
        ctx.drawImage(pip.c, ex - ps / 2, ey - ps / 2, ps, ps);
      }
      if (m.flash > 0 && (!this.crowd || m.boss || m.elite)) {
        // additive white hit-flash (cached glow, no per-frame gradient)
        const g = glowSprite("#ffffff", true);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = Math.min(0.6, m.flash * 4);
        const r = m.r * sc * 1.2;
        ctx.drawImage(g.c, m.x - r, m.y - r, r * 2, r * 2);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      }
      if (bl && (!this.crowd || m.boss || m.elite)) {
        bl.light(m.x + Math.cos(ang) * m.r * 0.4, m.y + Math.sin(ang) * m.r * 0.4, m.boss ? 46 : 12, m.boss ? "#ff5a3a" : "#ff7a4a", m.boss ? 0.9 : 0.55);
      }
      if (m.boss || m.hp < m.maxHp) {
        const bw = m.boss ? 60 : m.elite ? 32 : 22;
        ctx.fillStyle = "#1a1a1c";
        ctx.fillRect(m.x - bw / 2, m.y - m.r * sc - 10, bw, 3);
        ctx.fillStyle = m.boss ? "#ff6a4a" : m.elite ? "#ffd166" : "#9ab884";
        ctx.fillRect(m.x - bw / 2, m.y - m.r * sc - 10, bw * Math.max(0, m.hp / m.maxHp), 3);
      }
    }
    // bullets: streak + cached glow core (no per-bullet gradients)
    ctx.lineCap = "round";
    for (const b of this.bullets) {
      if (!b.alive || !inView(b.x, b.y, 30)) continue;
      const spd = Math.hypot(b.vx, b.vy) || 1;
      if (prof.trails && !this.crowd) {
        const trailLen = Math.min(28, spd * 0.035);
        ctx.strokeStyle = b.color;
        ctx.globalAlpha = b.friendly ? 0.55 : 0.6;
        ctx.lineWidth = b.r * 1.2;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - (b.vx / spd) * trailLen, b.y - (b.vy / spd) * trailLen);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const g = glowSprite(b.color, true);
      // enemy shots never shrink or lose their outline in a crowd: that is when they matter most
      const r = b.r * (b.friendly ? 2.4 * (this.crowd ? 0.82 : 1) : 3);
      ctx.drawImage(g.c, b.x - r, b.y - r, r * 2, r * 2);
      if (!b.friendly) {
        ctx.strokeStyle = "rgba(255,240,225,0.9)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 1, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (bl && !this.crowd) bl.light(b.x, b.y, b.r * (b.friendly ? 4.5 : 6), b.color, b.friendly ? 0.35 : 0.8);
    }
    for (const r of this.rings) {
      if (!r.alive) continue;
      const a = Math.max(0, r.life / r.max);
      ctx.globalAlpha = a * 0.85;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = r.width * (0.6 + a * 0.6);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (bl && r.maxR > 90) {
        bl.ctx.globalAlpha = a * 0.22;
        bl.ctx.strokeStyle = r.color;
        bl.ctx.lineWidth = r.width * 3;
        bl.ctx.beginPath();
        bl.ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
        bl.ctx.stroke();
      }
    }
    // particles
    for (const p of this.fx) {
      if (!p.alive || p.kind !== 2 || !inView(p.x, p.y, p.size)) continue;
      const s2 = softSprite(p.color);
      ctx.globalAlpha = (p.life / p.max) * 0.8;
      ctx.drawImage(s2.c, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
    }
    ctx.globalAlpha = 1;
    for (const p of this.fx) {
      if (!p.alive || p.kind === 2 || !inView(p.x, p.y, 20)) continue;
      const a = p.life / p.max;
      if (p.kind === 4) {
        // dash afterimage
        const ghost = cachedSprite(`mech:${this.mechId}:${mechArtVersion()}`, 104, (c) => drawMechTop(c, this.mechId, 0));
        ctx.globalAlpha = a * 0.45;
        drawSprite(ctx, ghost, p.x, p.y, p.rot, MECH_ART);
      } else if (p.kind === 0) {
        if (this.crowd) {
          this.sparkQueue.push(p);
        } else {
          ctx.globalAlpha = a;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
          ctx.stroke();
        }
      } else if (p.kind === 1) {
        const g = glowSprite(p.color, true);
        ctx.globalAlpha = a;
        const big = p.size > 12;
        const r = big ? Math.min(90, p.size * 0.8) : p.size * 2.2;
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = a * (big ? 0.75 : 1);
        ctx.drawImage(g.c, p.x - r, p.y - r, r * 2, r * 2);
        ctx.globalCompositeOperation = "source-over";
        if (bl) bl.light(p.x, p.y, big ? p.size * 1.4 : r * 2.2, p.color, a * (big ? 0.6 : 0.8));
      } else if (this.crowd) {
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.35, p.size, p.size * 0.7);
      } else {
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.fillStyle = p.color;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7);
        ctx.restore();
      }
    }
    if (this.sparkQueue.length) {
      this.drawSparkBatch(ctx);
      this.sparkQueue.length = 0;
    }
    ctx.globalAlpha = 1;
    // per-mech booster flames at the sprite's thruster ports (pattern + colour per mech)
    const accent = MECH_MAP[this.mechId].accent;
    const boost = MECH_BOOSTERS[this.mechId];
    const moveSpd = Math.hypot(this.pvx, this.pvy);
    const k = Math.min(1, moveSpd / 260);
    const ca = Math.cos(this.aim);
    const sa = Math.sin(this.aim);
    const flameCol = glowSprite(boost.color, false);
    const flameCore = glowSprite(boost.core, true);
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < boost.ports.length; i++) {
      const lx = boost.ports[i]![0] * MECH_ART;
      const ly = boost.ports[i]![1] * MECH_ART;
      const wx = this.px + lx * ca - ly * sa;
      const wy = this.py + lx * sa + ly * ca;
      let f = 1;
      if (boost.pattern === "pulse") f = 0.8 + 0.25 * Math.sin(this.time * 18);
      else if (boost.pattern === "flicker") f = 0.75 + Math.random() * 0.45;
      else if (boost.pattern === "stagger") f = 0.75 + 0.3 * Math.sin(this.time * 22 + i * 1.7);
      const r = (5 + k * 9) * boost.size * f;
      // flame tail trails opposite the aim (thrust out the back)
      const tx = wx - ca * r * 0.9;
      const ty = wy - sa * r * 0.9;
      ctx.globalAlpha = 0.55 + 0.35 * k;
      ctx.drawImage(flameCol.c, tx - r * 1.4, ty - r * 1.4, r * 2.8, r * 2.8);
      ctx.globalAlpha = 0.9;
      ctx.drawImage(flameCore.c, wx - r * 0.5, wy - r * 0.5, r, r);
      if (bl && !this.crowd) bl.light(tx, ty, r * 2.6, boost.color, 0.5 + 0.4 * k);
      if (prof.trails && !this.crowd && moveSpd > 20 && Math.random() < 0.35) {
        const p = this.allocFx();
        if (p) {
          p.alive = true; p.kind = 1; p.x = tx; p.y = ty;
          p.vx = -ca * 90 + (Math.random() - 0.5) * 30; p.vy = -sa * 90 + (Math.random() - 0.5) * 30;
          p.life = 0.22; p.max = 0.22; p.size = 1.5 + k * 2 * boost.size; p.color = boost.color;
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if (bl) {
      bl.light(this.px, this.py, 64, accent, 0.28);
      if (this.overdriveT > 0) bl.light(this.px, this.py, 110, "#ffd166", 0.5);
    }
    ctx.save();
    ctx.translate(this.px, this.py);
    ctx.rotate(this.aim);
    if (this.mechId === "kite" && this.kiteBufferReady) {
      ctx.strokeStyle = this.kiteFast ? "rgba(255,90,138,0.85)" : "rgba(255,90,138,0.35)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 30, -0.8, 0.8);
      ctx.stroke();
    }
    if (this.shield > 0) {
      ctx.strokeStyle = "rgba(197,205,214,0.7)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 26, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (this.invuln > 0) ctx.globalAlpha = 0.55 + Math.sin(this.time * 30) * 0.2;
    // cached sprite (rasterised once at 2x; the key changes when the mech art finishes loading)
    const mechSpr = cachedSprite(`mech:${this.mechId}:${mechArtVersion()}`, 104, (c) => drawMechTop(c, this.mechId, 0));
    const wrecked = this.over && this.hp <= 0;
    if (!wrecked) ctx.drawImage(mechSpr.c, -mechSpr.half * MECH_ART, -mechSpr.half * MECH_ART, mechSpr.half * 2 * MECH_ART, mechSpr.half * 2 * MECH_ART);
    ctx.restore();
    ctx.globalAlpha = 1;
    // True hitbox: enemy shots only hurt inside this small ring (build sheet: visible hitbox).
    // It doubles as the dash gauge: the ring refills clockwise and brightens when ready.
    const dashK = 1 - this.dashCd / DASH.cooldown;
    ctx.strokeStyle = "rgba(127,232,255,0.22)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(this.px, this.py, 16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = dashK >= 1 ? "rgba(180,244,255,0.95)" : "rgba(127,232,255,0.6)";
    ctx.beginPath();
    ctx.arc(this.px, this.py, 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * dashK);
    ctx.stroke();
    ctx.fillStyle = "#e9fbff";
    ctx.beginPath();
    ctx.arc(this.px, this.py, 2.5, 0, Math.PI * 2);
    ctx.fill();
    // auto-aim lock: a thin ring in the frame's accent on the enemy the guns are tracking
    const at = this.autoTarget;
    if (at && at.alive && at !== this.focusTarget) {
      ctx.strokeStyle = MECH_MAP[this.mechId].accent;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(at.x, at.y, at.r + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    this.drawSquad(ctx, mechSpr, bl);
    // Aim line + reticle drawn on the exact angle the guns fire at (assist included),
    // so what you see is where the shots go.
    {
      const locked = !!this.autoTarget && this.autoTarget.alive;
      const on = this.aimManual ? 1 : locked ? 0.8 : 0.45;
      ctx.save();
      ctx.translate(this.px, this.py);
      ctx.rotate(this.fireAim);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = MECH_MAP[this.mechId].accent;
      // faint sight line: short dashes that fade with distance
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        const d0 = 34 + i * 20;
        ctx.globalAlpha = on * 0.42 * (1 - i / 6);
        ctx.beginPath();
        ctx.moveTo(d0, 0);
        ctx.lineTo(d0 + 9, 0);
        ctx.stroke();
      }
      // chevron at the end of the line
      ctx.globalAlpha = this.aimManual ? 0.9 : locked ? 0.75 : 0.4;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(150, -7);
      ctx.lineTo(158, 0);
      ctx.lineTo(150, 7);
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    }
    this.drawZones(ctx);
    this.drawStormCoil(ctx);
    if (this.lure.t > 0) {
      const g = glowSprite("#ffb347", true);
      const pr = 12 + Math.sin(this.time * 12) * 2;
      ctx.drawImage(g.c, this.lure.x - pr, this.lure.y - pr, pr * 2, pr * 2);
      ctx.strokeStyle = "rgba(255,179,71,0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(this.lure.x, this.lure.y, Math.max(18, this.lure.r * (this.lure.t / ABILITY.moth.lure)), 0, Math.PI * 2);
      ctx.stroke();
      if (bl) bl.light(this.lure.x, this.lure.y, 36, "#ffb347", 0.45);
    }
    if (this.moltenT > 0) {
      ctx.strokeStyle = `rgba(255,122,42,${0.4 + 0.2 * Math.sin(this.time * 16)})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.px, this.py, 28, 0, Math.PI * 2);
      ctx.stroke();
      if (bl) bl.light(this.px, this.py, 48, "#ff7a2a", 0.35);
    }
    if (this.aegisT > 0) {
      ctx.save();
      ctx.translate(this.px, this.py);
      ctx.rotate(this.aegisAng);
      ctx.strokeStyle = "rgba(232, 196, 154, 0.85)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(8, 0, 30, -ABILITY.dune.aegisHalf, ABILITY.dune.aegisHalf);
      ctx.stroke();
      ctx.restore();
    }
    if (this.wardT > 0) {
      ctx.strokeStyle = "rgba(90, 224, 255, 0.7)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(this.px, this.py, 22, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const d of this.decoys) {
      if (d.t <= 0) continue;
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.15 * Math.sin(this.time * 16);
      ctx.translate(d.x, d.y);
      ctx.rotate(this.aim);
      ctx.drawImage(mechSpr.c, -mechSpr.half, -mechSpr.half, mechSpr.half * 2, mechSpr.half * 2);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (this.coils > 0) {
      for (let i = 0; i < 3; i++) {
        const a = this.time * 4 + (i * Math.PI * 2) / 3;
        const cx = this.px + Math.cos(a) * 50;
        const cy = this.py + Math.sin(a) * 50;
        const g = glowSprite("#7ae0a0", true);
        ctx.drawImage(g.c, cx - 12, cy - 12, 24, 24);
        if (bl) bl.light(cx, cy, 26, "#7ae0a0", 0.7);
      }
    }
    ctx.textAlign = "center";
    for (const f of this.floats) {
      if (!f.alive) continue;
      const a = Math.max(0, f.life / f.max);
      const pop = f.crit ? 1 + Math.max(0, (f.life / f.max - 0.75) * 2) : 1;
      ctx.globalAlpha = a;
      ctx.font = f.crit ? `bold ${Math.round(16 * pop)}px ${FONT}` : `bold 13px ${FONT}`;
      ctx.fillStyle = "#0a0a0c";
      ctx.fillText(f.text, f.x + 1, f.y + 1.5);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // ---- post-processing ----
    if (bl) bl.composite(ctx, 0.7);
    ctx.drawImage(vignette(w, h, prof.grade ? SECTORS[this.sector]!.gradeTint : "", prof.grade), 0, 0, w, h);
    this.drawEdgeThreats(ctx, camX, camY, w, h);
    if (this.hurtT > 0) {
      ctx.globalAlpha = this.hurtT * 1.2;
      ctx.strokeStyle = "#ff3a2a";
      ctx.lineWidth = 18;
      ctx.strokeRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    if (this.flashT > 0) {
      // edge pulse only — a full-screen wash hides the fight
      const a = Math.min(0.16, this.flashT * 0.7);
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.46, w / 2, h / 2, Math.max(w, h) * 0.72);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, withAlpha(this.flashColor, a));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    this.drawUplinkHud(ctx, w, h);
    this.drawMinimap(ctx, w);
    this.drawAnnounce(ctx, w, h);
    this.drawVignette(ctx, w, h);
    if (this.paused && !this.leveling && !this.over) {
      ctx.fillStyle = "rgba(9,9,11,0.45)";
      ctx.fillRect(0, 0, w, h);
    }
  }

  /** Wingmen, the Focus target bracket and the Regroup guard bubble. */
  private drawSquad(ctx: CanvasRenderingContext2D, mechSpr: { c: HTMLCanvasElement | OffscreenCanvas; half: number }, bl: BloomLayer | null) {
    const t = this.renderT;
    const cyan = "#7fe8ff";
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 6);
    if (this.squadOrder === "regroup") {
      ctx.save();
      ctx.strokeStyle = cyan;
      ctx.globalAlpha = 0.28 + 0.18 * pulse;
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = -this.time * 30;
      ctx.beginPath();
      ctx.arc(this.px, this.py, 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const ft = this.focusTarget;
    if (ft && ft.alive) {
      const r = ft.r + 12 + 3 * pulse;
      ctx.save();
      ctx.translate(ft.x, ft.y);
      ctx.rotate(this.time * 1.6);
      ctx.strokeStyle = cyan;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      for (let k = 0; k < 4; k++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(r, -r * 0.45);
        ctx.lineTo(r, -r);
        ctx.lineTo(r * 0.55, -r);
        ctx.stroke();
      }
      ctx.restore();
    }
    const size = mechSpr.half * 2 * 0.5;
    const glow = glowSprite(cyan, true);
    for (const w of this.wings) {
      const wx = w.prevX + (w.x - w.prevX) * t;
      const wy = w.prevY + (w.y - w.prevY) * t;
      const wa = w.prevAng + angleDiff(w.prevAng, w.ang) * t;
      ctx.globalAlpha = 0.5;
      ctx.drawImage(glow.c, wx - 22, wy - 22, 44, 44);
      ctx.globalAlpha = 1;
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(wa);
      ctx.drawImage(mechSpr.c, -size / 2, -size / 2, size, size);
      ctx.restore();
      // cyan IFF ring: friend at a glance, even over busy fights
      ctx.strokeStyle = cyan;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(wx, wy, size * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      if (w.flash > 0) {
        ctx.globalAlpha = 0.9;
        const mx = wx + Math.cos(wa) * 13;
        const my = wy + Math.sin(wa) * 13;
        ctx.drawImage(glow.c, mx - 7, my - 7, 14, 14);
      }
      ctx.globalAlpha = 1;
      if (bl && !this.crowd) bl.light(wx, wy, 30, cyan, 0.3);
    }
    if (this.squadFlashT > 0) {
      ctx.globalAlpha = this.squadFlashT * 1.4;
      ctx.strokeStyle = cyan;
      ctx.lineWidth = 2;
      for (const w of this.wings) {
        ctx.beginPath();
        ctx.moveTo(this.px, this.py);
        ctx.lineTo(w.x, w.y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  /** Capacitor hoop, drawn over the Static Net so the buffer stays readable. */
  private drawStormCoil(ctx: CanvasRenderingContext2D) {
    if (this.mechId !== "storm" || this.stormCoilMax <= 0 || this.stormCoil <= 0) return;
    const frac = Math.max(0, Math.min(1, this.stormCoil / this.stormCoilMax));
    const r = 34;
    const accent = "255, 58, 122";
    ctx.save();
    ctx.translate(this.px, this.py);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(8, 10, 16, 0.62)";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${accent}, 0.28)`;
    ctx.lineWidth = 1.75;
    ctx.stroke();
    const start = -Math.PI / 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, start, start + Math.PI * 2 * frac);
    ctx.strokeStyle = "rgba(8, 6, 12, 0.92)";
    ctx.lineWidth = 6.5;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${accent}, 0.98)`;
    ctx.lineWidth = 3.75;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 246, 250, 0.95)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  private drawZones(ctx: CanvasRenderingContext2D) {
    for (const z of this.zones) {
      if (!z.alive) continue;
      ctx.save();
      if (z.kind === "ribbon") {
        ctx.strokeStyle = z.color;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(z.x, z.y);
        ctx.lineTo(z.x2, z.y2);
        ctx.stroke();
      } else if (z.kind === "mine") {
        ctx.strokeStyle = z.color;
        ctx.globalAlpha = z.arm > 0 ? 0.35 : 0.9;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.arm > 0 ? 6 : 8, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = z.color;
        ctx.globalAlpha = z.kind === "net" ? 0.08 : 0.16;
        ctx.beginPath();
        ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = z.color;
        ctx.lineWidth = 1.25;
        ctx.setLineDash(z.kind === "net" ? [6, 5] : []);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
  }

  /** One stroke per spark colour when the fight is crowded. Same streaks, far fewer draw calls. */
  private drawSparkBatch(ctx: CanvasRenderingContext2D) {
    for (let i = 0; i < this.sparkKeys.length; i++) this.sparkGroups.get(this.sparkKeys[i]!)!.length = 0;
    this.sparkKeys.length = 0;
    for (const p of this.sparkQueue) {
      let g = this.sparkGroups.get(p.color);
      if (!g) {
        g = [];
        this.sparkGroups.set(p.color, g);
      }
      if (g.length === 0) this.sparkKeys.push(p.color);
      g.push(p);
    }
    ctx.lineCap = "round";
    ctx.globalAlpha = 0.9;
    for (let i = 0; i < this.sparkKeys.length; i++) {
      const g = this.sparkGroups.get(this.sparkKeys[i]!)!;
      if (!g.length) continue;
      ctx.beginPath();
      ctx.strokeStyle = g[0]!.color;
      ctx.lineWidth = g[0]!.size;
      for (const p of g) {
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04);
      }
      ctx.stroke();
    }
  }

  /** Chevrons for hulls clipped by the view, with a brighter mark for walkers. */
  private drawEdgeThreats(ctx: CanvasRenderingContext2D, camX: number, camY: number, w: number, h: number) {
    const band = 72;
    // anything under the top readout is hidden by it, so it gets a marker too
    const topBand = readoutBand(w, h);
    const marks: { sx: number; sy: number; d: number; kind: string; boss: boolean; off: boolean }[] = [];
    for (const m of this.mobs) {
      if (!m.alive || m.kind === "swarm") continue;
      const sx = w / 2 + (m.x - camX) * this.zoom;
      const sy = h / 2 + (m.y - camY) * this.zoom;
      const off = sx < 0 || sx > w || sy < 0 || sy > h;
      const near = sx < band || sx > w - band || sy < topBand || sy > h - band;
      if (!off && !near) continue;
      const d = Math.hypot(m.x - this.px, m.y - this.py);
      if (!m.boss && !m.elite && d > 480) continue;
      marks.push({ sx, sy, d, kind: m.kind, boss: m.boss, off });
    }
    marks.sort((a, b) => a.d - b.d);
    const bar = this.mobs.some((m) => m.alive && m.boss) ? bossBarRect(w, h) : null;
    const n = Math.min(6, marks.length);
    for (let i = 0; i < n; i++) {
      const t = marks[i]!;
      const walker = t.kind === "walker" || t.kind === "crawler";
      const ang = Math.atan2(t.sy - h / 2, t.sx - w / 2);
      const clamped = clampThreatMark(t.sx, t.sy, w, h);
      let ex = clamped.x;
      let ey = clamped.y;
      for (let j = 0; j < i; j++) {
        const prev = marks[j]!;
        if ((ex - prev.sx) ** 2 + (ey - prev.sy) ** 2 < 18 * 18) {
          const tangent = Math.atan2(ey - h / 2, ex - w / 2) + Math.PI / 2;
          const nudged = clampThreatMark(ex + Math.cos(tangent) * 20, ey + Math.sin(tangent) * 20, w, h);
          ex = nudged.x;
          ey = nudged.y;
        }
      }
      if (bar && pointInRect(ex, ey, bar, 14)) ey = bar.y + bar.h + 16;
      t.sx = ex;
      t.sy = ey;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      const s = t.boss ? 15 : walker ? 13 : 9;
      ctx.fillStyle = enemyRim(t.kind);
      ctx.globalAlpha = walker || t.boss ? 0.96 : 0.78;
      ctx.beginPath();
      ctx.moveTo(s, 0);
      ctx.lineTo(-s * 0.65, s * 0.55);
      ctx.lineTo(-s * 0.65, -s * 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = walker || t.boss ? 2 : 1.2;
      ctx.strokeStyle = "#0c0e14";
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawObjectives(ctx: CanvasRenderingContext2D) {
    for (const hz of this.hazards) {
      if (!hz.alive) continue;
      const k = 1 - hz.t / hz.max;
      ctx.globalAlpha = 0.12 + 0.25 * k;
      ctx.fillStyle = hz.color;
      ctx.beginPath();
      ctx.arc(hz.x, hz.y, hz.r * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.strokeStyle = hz.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hz.x, hz.y, hz.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const u = this.uplink;
    if (!u.active) return;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
    ctx.fillStyle = `rgba(122,224,160,${0.06 + pulse * 0.06})`;
    ctx.strokeStyle = "rgba(122,224,160,0.8)";
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.arc(u.x, u.y, u.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(u.x, u.y, u.r + 8, -Math.PI / 2, -Math.PI / 2 + (u.progress / u.need) * Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#7ae0a0";
    ctx.fillRect(u.x - 6, u.y - 14, 12, 28);
    ctx.fillRect(u.x - 14, u.y - 4, 28, 8);
  }

  private drawUplinkHud(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const u = this.uplink;
    if (!u.active) return;
    const dx = (u.x - this.camX) * this.zoom;
    const dy = (u.y - this.camY) * this.zoom;
    if (Math.abs(dx) > w / 2 - 20 || Math.abs(dy) > h / 2 - 20) {
      const a = Math.atan2(dy, dx);
      const rx = w / 2 - 34;
      const ry = h / 2 - 140;
      const t = Math.min(rx / Math.abs(Math.cos(a) || 1e-6), ry / Math.abs(Math.sin(a) || 1e-6));
      ctx.save();
      ctx.translate(w / 2 + Math.cos(a) * t, h / 2 + Math.sin(a) * t);
      ctx.rotate(a);
      ctx.fillStyle = "#7ae0a0";
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-8, -9);
      ctx.lineTo(-8, 9);
      ctx.fill();
      ctx.restore();
    }
    ctx.save();
    ctx.textAlign = "center";
    ctx.font = `bold 15px ${FONT}`;
    ctx.fillStyle = "#7ae0a0";
    ctx.fillText(`UPLINK ${Math.floor((u.progress / u.need) * 100)}% · ${Math.ceil(u.timeLeft)}s`, w / 2, w > h ? h - 22 : h - 150);
    ctx.restore();
  }

  private drawMinimap(ctx: CanvasRenderingContext2D, w: number) {
    const mm = minimapCenter(w);
    const size = mm.r * 2;
    const cx = mm.cx;
    const cy = mm.cy;
    const range = 900;
    const scale = size / 2 / range;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = "rgba(12,12,15,0.55)";
    ctx.fillRect(cx - size / 2, cy - size / 2, size, size);
    for (const m of this.mobs) {
      if (!m.alive) continue;
      const dx = m.x - this.px;
      const dy = m.y - this.py;
      const d = Math.hypot(dx, dy);
      if (d > range) continue;
      const mx = cx + dx * scale;
      const my = cy + dy * scale;
      ctx.fillStyle = m.boss ? "#ff5a4a" : m.elite ? "#ffd166" : "#8a9a78";
      const ms = m.boss ? 6 : m.elite ? 3.5 : 2.5;
      ctx.fillRect(mx - ms / 2, my - ms / 2, ms, ms);
    }
    for (const p of this.picks) {
      if (!p.alive || p.kind === "xp") continue;
      const dx = p.x - this.px;
      const dy = p.y - this.py;
      const d = Math.hypot(dx, dy);
      if (d > range) continue;
      ctx.fillStyle = p.kind === "chest" ? "#e8c84a" : "#5ec8e8";
      ctx.fillRect(cx + dx * scale - 1, cy + dy * scale - 1, 2, 2);
    }
    if (this.uplink.active) {
      const ux = Math.max(-range, Math.min(range, this.uplink.x - this.px)) * scale;
      const uy = Math.max(-range, Math.min(range, this.uplink.y - this.py)) * scale;
      ctx.fillStyle = "#7ae0a0";
      ctx.fillRect(cx + ux - 3, cy + uy - 3, 6, 6);
    }
    ctx.fillStyle = MECH_MAP[this.mechId].accent;
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = "rgba(236,236,232,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.stroke();
  }

  private drawAnnounce(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (this.announceT <= 0) return;
    const since = this.announceMax - this.announceT;
    const a = Math.min(1, this.announceT / 0.4, since / 0.25);
    const pop = 1 + Math.max(0, 0.25 - since) * 0.8;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, a));
    ctx.textAlign = "center";
    let size = 26;
    ctx.font = `bold ${size}px ${FONT}`;
    const tw = ctx.measureText(this.announceText).width;
    if (tw > w - 32) size = Math.floor((size * (w - 32)) / tw);
    size = Math.round(size * pop);
    ctx.font = `bold ${size}px ${FONT}`;
    // landscape: tuck it above the ship instead of across it
    const y = w > h ? 122 : 232;
    ctx.fillStyle = "rgba(10,10,12,0.75)";
    ctx.fillText(this.announceText, w / 2 + 1.5, y + 2);
    ctx.fillStyle = "#c45c4a";
    ctx.fillText(this.announceText, w / 2 + 1, y + 1);
    ctx.fillStyle = "#f2e8dc";
    ctx.fillText(this.announceText, w / 2, y);
    ctx.restore();
  }

  private drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const frac = this.maxHp > 0 ? this.hp / this.maxHp : 1;
    if (frac >= 0.32) return;
    const pulse = 0.25 + Math.sin(this.time * 7) * 0.12 + (0.32 - frac) * 0.9;
    const g = ctx.createRadialGradient(
      w / 2, h / 2, Math.min(w, h) * 0.28,
      w / 2, h / 2, Math.max(w, h) * 0.72,
    );
    g.addColorStop(0, "rgba(196,92,74,0)");
    g.addColorStop(1, `rgba(196,92,74,${Math.max(0, Math.min(0.55, pulse))})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  private drawGround(ctx: CanvasRenderingContext2D, camX: number, camY: number, w: number, h: number) {
    const pad = 80;
    const x0 = camX - w / 2 - pad;
    const y0 = camY - h / 2 - pad;
    const x1 = camX + w / 2 + pad;
    const y1 = camY + h / 2 + pad;
    const sec = SECTORS[this.sector]!;
    let pat = this.floorPat[this.sector];
    if (!pat) {
      pat = ctx.createPattern(floorTile(sec.tex), "repeat");
      this.floorPat[this.sector] = pat;
    }
    ctx.fillStyle = pat ?? sec.floor;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    // slow pulsing energy grid over the plates
    const pulse = 0.03 + this.sector * 0.012 + Math.sin(this.time * 0.6) * 0.012;
    ctx.strokeStyle = `rgba(${sec.grid},${pulse})`;
    ctx.lineWidth = 1;
    const tile = 128;
    const sx = Math.floor(x0 / tile) * tile;
    const sy = Math.floor(y0 / tile) * tile;
    ctx.beginPath();
    for (let x = sx; x < x1; x += tile) {
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
    }
    for (let y = sy; y < y1; y += tile) {
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
    }
    ctx.stroke();
    drawDecals(ctx, this.sector, x0, y0, x1, y1);
    const burn = softSprite("#000000");
    for (const s of this.scorch) {
      if (s.x < x0 || s.x > x1 || s.y < y0 || s.y > y1) continue;
      ctx.drawImage(burn.c, s.x - s.r, s.y - s.r, s.r * 2, s.r * 2);
    }
    // world-boundary danger perimeter
    ctx.fillStyle = "rgba(4,5,8,0.72)";
    if (x0 < 20) ctx.fillRect(x0, y0, 20 - x0, y1 - y0);
    if (x1 > WORLD - 20) ctx.fillRect(WORLD - 20, y0, x1 - WORLD + 20, y1 - y0);
    if (y0 < 20) ctx.fillRect(x0, y0, x1 - x0, 20 - y0);
    if (y1 > WORLD - 20) ctx.fillRect(x0, WORLD - 20, x1 - x0, y1 - WORLD + 20);
    ctx.strokeStyle = "rgba(196,92,74,0.14)";
    ctx.lineWidth = 10;
    ctx.strokeRect(20, 20, WORLD - 40, WORLD - 40);
    ctx.strokeStyle = "rgba(224,140,90,0.4)";
    ctx.lineWidth = 2;
    ctx.strokeRect(20, 20, WORLD - 40, WORLD - 40);
  }
}

declare global {
  interface Window {
    __controlsTest?: {
      getYaw: () => number;
      getSpeed: () => number;
      camera?: () => { x: number; y: number };
      aim?: () => { aim: number; fire: number; manual: boolean; screen: { x: number; y: number } };
      setKeys: (codes: string[]) => void;
      state?: () => Record<string, unknown>;
      spawn?: (n: number) => void;
      skipTo?: (t: number) => void;
      god?: (v: boolean) => void;
      kill?: () => void;
      setQuality?: (v: "auto" | "high" | "low") => void;
    };
  }
}
