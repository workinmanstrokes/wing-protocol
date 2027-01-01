import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronsRight, Crosshair, Expand, Move, Pause, Play, PlayCircle, Shield, Volume2, VolumeX, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Combat } from "@/game/combat";
import { MECH_MAP, PERK_MAP, evolutionFor } from "@/game/data";
import { PerkIcon } from "@/components/perk-icon";
import { gameAudio } from "@/game/audio";
import { GameInput } from "@/game/input";
import { isDashTap } from "@/game/dash";
import { nextGoal } from "@/game/next-goal";
import { SQUAD_ORDERS, type SquadOrder } from "@/game/squad";
import {
  doubleExtractLoot,
  extractAdsLeftToday,
  getSave,
  settleBossFight,
  settleSortie,
  settleTower,
  settleTowerFloor,
  type RunPayout,
} from "@/game/save";
import { bossRushConfig, eliteConfig, firstSortieConfig, sortieConfig, type RunConfig } from "@/game/meta/modes";
import { canDoubleExtract } from "@/game/meta/extract";
import { rewardedAdAvailable, showRewardedAd } from "@/game/meta/ads";
import { portalCommercialBreak, portalGameplay, portalLoadingFinished } from "@/game/portal";
import {
  isBossFloor,
  rollBuff,
  roomChoices,
  towerFloorConfig,
  type Room,
  type RoomKind,
  type TowerBuff,
} from "@/game/meta/tower";
import type { HudState, MechId, PerkId, RunResult } from "@/game/types";
import { MainMenu, type MenuTab } from "@/components/menu/main-menu";
import { MenuBackground } from "@/components/menu/menu-bg";
import type { StartSpec } from "@/components/menu/play-tab";
import { AimAssistToggle, AudioSettings, GraphicsToggle, HapticsToggle } from "@/components/menu/settings";
import { Eyebrow, MechPortrait, RewardLine, rarityClass, useSave } from "@/components/menu/shared";
import { BuildStamp } from "@/components/build-stamp";

type Screen = "menu" | "combat" | "results" | "tower";

interface TowerRun {
  floor: number;
  room: RoomKind;
  buffs: TowerBuff[];
  hpFrac: number;
  cleared: number;
  gained: TowerBuff | null;
  choices: Room[];
}

interface Run {
  spec: StartSpec;
  cfg: RunConfig;
  tower?: TowerRun;
}

interface Outcome {
  result: RunResult;
  payout: RunPayout;
  label: string;
  tower?: { cleared: number; best: boolean };
}

function configFor(spec: StartSpec): RunConfig {
  if (spec.kind === "first") return firstSortieConfig();
  if (spec.kind === "elite") return eliteConfig(spec.boss, spec.mods);
  if (spec.kind === "rush") return bossRushConfig();
  if (spec.kind === "tower") return towerFloorConfig(1, "fight", [], 1);
  return sortieConfig();
}

export function GameApp() {
  const save = useSave();
  const [screen, setScreen] = useState<Screen>("menu");
  const [tab, setTab] = useState<MenuTab>("play");
  const [hud, setHud] = useState<HudState | null>(null);
  const [choices, setChoices] = useState<PerkId[] | null>(null);
  const [owned, setOwned] = useState<Partial<Record<PerkId, number>>>({});
  const holdCombat = useCallback((v: boolean) => combatRef.current?.hold(v), []);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [muted, setMuted] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [runId, setRunId] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const combatRef = useRef<Combat | null>(null);
  const inputRef = useRef(new GameInput());
  const audioRef = useRef(gameAudio);
  const runRef = useRef(run);
  runRef.current = run;

  // Saved audio prefs; first tap/key anywhere unlocks WebAudio (mobile autoplay rules).
  const prefsRead = useRef(false);
  useEffect(() => {
    if (!prefsRead.current) {
      prefsRead.current = true;
      const saved = audioRef.current.getPrefs().muted;
      if (saved !== muted) {
        setMuted(saved);
        return;
      }
    }
    audioRef.current.setMuted(muted);
  }, [muted]);
  useEffect(() => audioRef.current.installUnlock(), []);
  const paused = !!hud?.paused || !!choices;
  useEffect(() => {
    audioRef.current.setScene(screen === "combat" ? "combat" : "menu", screen === "combat" && paused);
  }, [screen, paused]);
  // UI clicks: one listener for every menu button (data-sfx="back" | "none" to override).
  const onUiClick = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest?.("button, [role=tab], [role=radio]") as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    if (screen === "combat" && !paused) return; // in-fight controls have their own sounds
    const kind = el.dataset.sfx;
    if (kind === "none") return;
    audioRef.current.unlock();
    if (kind === "back" || /close|back/i.test(el.getAttribute("aria-label") ?? "")) audioRef.current.ui("back");
    else setTimeout(() => audioRef.current.ui("click"), 0);
  };

  // Web portals (no-op elsewhere): loading done once the menu is up; gameplay = live, unpaused combat.
  useEffect(() => {
    void portalLoadingFinished();
  }, []);
  const live = screen === "combat" && !hud?.paused && !choices;
  useEffect(() => {
    void portalGameplay(live);
  }, [live]);

  // PWA update gate (public/ios.js): a new build waits while a run, tower climb or its results are up,
  // and only applies once the player is back on the menu, so an update never ends a mission.
  useEffect(() => {
    document.documentElement.dataset.wpBusy = screen === "menu" ? "0" : "1";
    window.dispatchEvent(new Event("wp-play-state"));
  }, [screen]);

  const bankTower = (t: TowerRun) => {
    const p = settleTower(t.cleared);
    setOutcome({
      result: { survived: t.cleared > 0, time: 0, kills: 0, xp: 0, level: 0, credits: p.credits, keys: 0, loot: [], bosses: 0 },
      payout: p,
      label: "Tower climb",
      tower: { cleared: t.cleared, best: p.best },
    });
    setScreen("results");
  };

  // Android hardware back: pause in combat, back to menu elsewhere, exit from the menu.
  const screenRef = useRef(screen);
  screenRef.current = screen;
  useEffect(() => {
    let remove: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isNativePlatform() || cancelled) return;
      const { App } = await import("@capacitor/app");
      const h = await App.addListener("backButton", () => {
        const sc = screenRef.current;
        if (sc === "combat") combatRef.current?.pause(true);
        else if (sc === "tower" && runRef.current?.tower) bankTower(runRef.current.tower);
        else if (sc === "results") setScreen("menu");
        else void App.exitApp();
      });
      remove = () => void h.remove();
      if (cancelled) remove();
    })();
    return () => {
      cancelled = true;
      remove?.();
    };
  }, []);

  const onOver = (r: RunResult) => {
    const cur = runRef.current;
    if (!cur) return;
    const spec = cur.spec;
    if (spec.kind === "tower" && cur.tower) {
      const t = cur.tower;
      settleTowerFloor(r);
      if (!r.survived) {
        bankTower(t);
        return;
      }
      const gained =
        t.room === "elite" || t.room === "boss" ? rollBuff(Math.random, true) : t.room === "cache" ? rollBuff(Math.random, false) : null;
      const next: TowerRun = {
        ...t,
        cleared: t.floor,
        hpFrac: r.hpFrac ?? t.hpFrac,
        buffs: gained ? [...t.buffs, gained] : t.buffs,
        gained,
        choices: roomChoices(t.floor + 1, Math.random),
      };
      setRun({ ...cur, tower: next });
      setScreen("tower");
      return;
    }
    let payout: RunPayout;
    if (spec.kind === "elite") payout = settleBossFight(r, spec.boss, spec.mods);
    else if (spec.kind === "rush") payout = settleBossFight(r, "rush", []);
    else payout = settleSortie(r);
    setOutcome({ result: r, payout, label: cur.cfg.label });
    setScreen("results");
  };
  const onOverRef = useRef(onOver);
  onOverRef.current = onOver;

  useEffect(() => {
    if (screen !== "combat") {
      combatRef.current?.destroy();
      combatRef.current = null;
      inputRef.current.detach();
      return;
    }
    const canvas = canvasRef.current;
    const cfg = runRef.current?.cfg;
    if (!canvas || !cfg) return;
    const input = inputRef.current;
    input.attach(canvas);
    const combat = new Combat(
      canvas,
      input,
      audioRef.current,
      getSave(),
      {
        onHud: setHud,
        onLevelUp: (c, have) => {
          setOwned(have);
          setChoices(c);
        },
        onOver: (r) => {
          setChoices(null);
          onOverRef.current(r);
        },
      },
      cfg,
    );
    combatRef.current = combat;
    return () => {
      combat.destroy();
      input.detach();
    };
  }, [screen, runId]);

  const launch = (next: Run) => {
    audioRef.current.unlock();
    audioRef.current.ui("confirm");
    setHud(null);
    setChoices(null);
    setOutcome(null);
    setRun(next);
    setRunId((n) => n + 1);
    setScreen("combat");
  };

  const start = (spec: StartSpec) => {
    const cfg = configFor(spec);
    const tower: TowerRun | undefined =
      spec.kind === "tower"
        ? { floor: 1, room: "fight", buffs: [], hpFrac: 1, cleared: 0, gained: null, choices: [] }
        : undefined;
    launch({ spec, cfg, tower });
  };

  const pickRoom = (room: Room) => {
    const cur = runRef.current;
    if (!cur?.tower) return;
    const t = cur.tower;
    const floor = t.floor + 1;
    const cfg = towerFloorConfig(floor, room.kind, t.buffs, t.hpFrac);
    launch({ ...cur, cfg, tower: { ...t, floor, room: room.kind, gained: null } });
  };

  return (
    <div className="safe-area relative h-dvh w-full overflow-hidden bg-bg font-sans text-fg" onClickCapture={onUiClick}>
      {screen === "menu" && <MainMenu tab={tab} setTab={setTab} muted={muted} setMuted={setMuted} onStart={start} />}
      {screen === "combat" && (
        <div
          className="relative h-full w-full select-none"
          onContextMenu={(e) => e.preventDefault()}
          style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
          data-testid="combat"
          data-mode={run?.cfg.mode}
        >
          <canvas ref={canvasRef} className="block h-full w-full touch-none" style={{ touchAction: "none" }} />
          <HudOverlay
            hud={hud}
            mechId={save.selected}
            label={run?.cfg.label ?? ""}
            bossMode={!!run?.cfg.endWhenBossesDown}
            muted={muted}
            onMute={() => setMuted((m) => !m)}
            onPause={() => combatRef.current?.pause(!(hud?.paused ?? false))}
          />
          <TouchPad input={inputRef.current} hud={hud} mechId={save.selected} />
          <SquadBar input={inputRef.current} hud={hud} />
          <ControlsBrief key={runId} onHold={holdCombat} />
          {choices && !hud?.over && (
            <LevelUp
              key={`${hud?.level}-${choices.join()}`}
              owned={owned}
              choices={choices}
              onPick={(id) => {
                // clear first: choosePerk may immediately queue the next level-up
                setChoices(null);
                combatRef.current?.choosePerk(id);
              }}
            />
          )}
          {hud?.paused && !choices && !hud.over && (
            <PauseMenu
              muted={muted}
              setMuted={setMuted}
              onResume={() => combatRef.current?.pause(false)}
              onQuit={() => {
                combatRef.current?.destroy();
                const t = runRef.current?.tower;
                if (t) bankTower(t);
                else setScreen("menu");
              }}
            />
          )}
        </div>
      )}
      {screen === "tower" && run?.tower && (
        <TowerRooms tower={run.tower} onPick={pickRoom} onBank={() => bankTower(run.tower!)} />
      )}
      {screen === "results" && outcome && (
        <Results
          outcome={outcome}
          onMenu={() => setScreen("menu")}
          onHangar={() => {
            setTab("hangar");
            setScreen("menu");
          }}
          onAgain={async () => {
            // Natural break between runs: a portal may show a commercial break here (never mid-run).
            await portalCommercialBreak();
            if (run) start(run.spec);
          }}
        />
      )}
    </div>
  );
}

function TowerRooms({ tower, onPick, onBank }: { tower: TowerRun; onPick: (r: Room) => void; onBank: () => void }) {
  const save = useSave();
  const next = tower.floor + 1;
  return (
    <div className="relative flex h-full flex-col overflow-y-auto p-4" data-testid="tower-rooms">
      <MenuBackground mech={save.selected} />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-bg/60" />
      <div className="relative mx-auto w-full max-w-lg pt-[18vh]">
        <Eyebrow>Tower · best floor {Math.max(save.towerBest, tower.cleared)}</Eyebrow>
        <h2 className="font-display text-3xl font-semibold">Floor {tower.floor} cleared</h2>
        {tower.gained && (
          <p className="mt-1 text-sm">
            Buff gained: <span className={tower.gained.rare ? "text-legend" : "text-rare"}>{tower.gained.name}</span>{" "}
            <span className="text-muted">({tower.gained.desc})</span>
          </p>
        )}
        <div className="mt-3">
          <p className="text-[11px] uppercase tracking-wider text-muted">Hull {Math.round(tower.hpFrac * 100)}%</p>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-elevated">
            <div className="h-full bg-hp" style={{ width: `${tower.hpFrac * 100}%` }} />
          </div>
        </div>
        {tower.buffs.length > 0 && (
          <p className="mt-2 text-xs text-muted">Buffs: {tower.buffs.map((b) => b.name).join(", ")}</p>
        )}
        <Eyebrow className="mt-5">{isBossFloor(next) ? `Floor ${next} · guardian` : `Choose floor ${next}`}</Eyebrow>
        <div className="mt-2 grid gap-2">
          {tower.choices.map((r) => (
            <button
              key={r.kind}
              type="button"
              data-room={r.kind}
              onClick={() => onPick(r)}
              className={cn(
                "min-h-16 rounded-xl border bg-surface/90 p-4 text-left backdrop-blur-sm hover:border-accent",
                r.kind === "boss" ? "border-danger/60" : "border-border",
              )}
            >
              <p className="font-display text-xl font-semibold">{r.name}</p>
              <p className="text-sm text-muted">{r.desc}</p>
            </button>
          ))}
        </div>
        <Button variant="secondary" className="mt-5 w-full" onClick={onBank} data-testid="tower-bank">
          Bank rewards &amp; return
        </Button>
      </div>
    </div>
  );
}

function HudOverlay({
  hud,
  mechId,
  label,
  bossMode,
  muted,
  onMute,
  onPause,
}: {
  hud: HudState | null;
  mechId: MechId;
  label: string;
  bossMode: boolean;
  muted: boolean;
  onMute: () => void;
  onPause: () => void;
}) {
  const mech = MECH_MAP[mechId];
  const hp = hud ? hud.hp / hud.maxHp : 1;
  const xp = hud ? hud.xp / hud.xpNext : 0;
  const t = hud ? Math.max(0, Math.ceil(hud.timeLeft)) : 0;
  const mm = Math.floor(t / 60);
  const ss = String(t % 60).padStart(2, "0");
  const skillReady = (hud?.skillCd ?? 0) <= 0;
  return (
    <div className="pointer-events-none absolute inset-0 p-3 sm:p-4">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[7.5rem] bg-[linear-gradient(to_bottom,#0c0e14_0%,#0c0e14_70%,transparent_100%)] landscape:h-24"
      />
      <div className="relative z-10 flex items-start justify-between gap-2 pr-[6.5rem] sm:gap-3">
        <div className="min-w-0 max-w-sm flex-1">
          <p className="truncate font-display text-[11px] font-semibold uppercase tracking-[0.2em] text-accent">
            {mech.name}
          </p>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-elevated ring-1 ring-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#a84a3a] to-hp transition-[width] duration-200"
              style={{ width: `${Math.max(0, hp) * 100}%` }}
            />
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated ring-1 ring-white/5">
            <div className="h-full rounded-full bg-xp transition-[width] duration-200" style={{ width: `${Math.max(0, xp) * 100}%` }} />
          </div>
          {/* Wraps between segments (never mid-segment) on narrow phones. */}
          <p
            className="mt-1 flex flex-wrap gap-x-2.5 font-mono text-xs leading-snug tabular-nums text-muted"
            data-testid="hull-readout"
          >
            <span className="whitespace-nowrap">
              Hull {Math.ceil(hud?.hp ?? 0)} · Lv {hud?.level ?? 1}
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <Crosshair className="size-3 opacity-70" aria-hidden />
              {hud?.kills ?? 0} down
            </span>
          </p>
          {(hud?.overdrive ?? 0) > 0 && (
            <p
              className="mt-1 animate-pulse font-display text-xs font-bold uppercase tracking-[0.2em]"
              style={{ color: "#e8c84a" }}
            >
              Overdrive {hud?.overdrive.toFixed(1)}s
            </p>
          )}
        </div>
        <div className="w-24 shrink-0 text-right landscape:w-[6.75rem]">
          <p className="font-display text-3xl font-semibold tabular-nums leading-none">
            {mm}:{ss}
          </p>
          <p className="mt-1 text-[10px] uppercase tracking-wider text-muted">{bossMode ? "time limit" : "until extract"}</p>
          {/* "First Sortie · 60 seconds" stacks as two tidy lines instead of wrapping mid-phrase */}
          <p className="mt-0.5 text-[10px] uppercase leading-tight tracking-wider text-subtle">
            {label.split(" · ").map((part, i) => (
              <span key={i} className="block truncate">
                {part}
              </span>
            ))}
          </p>
        </div>
      </div>
      {hud?.boss && (
        <div
          data-testid="boss-bar"
          className="absolute left-3 right-32 top-[7.9rem] z-10 landscape:right-auto landscape:top-[6.4rem] landscape:w-[min(260px,30vw)]"
        >
          <div className="flex items-baseline justify-between font-display text-xs font-bold uppercase leading-none tracking-[0.18em]">
            <span className="text-[#ff8a6a]">{hud.boss.name}</span>
            <span className="text-muted">Phase {hud.boss.phase}</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-black/70 ring-1 ring-[#ff8a6a]/40">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#ff3a2a] to-[#ff8a5c] transition-[width] duration-150"
              style={{ width: `${hud.boss.frac * 100}%` }}
            />
          </div>
        </div>
      )}
      {(hud?.combo ?? 0) >= 3 && (
        <p
          data-testid="combo-popup"
          className="absolute top-[10.25rem] left-1/2 z-10 -translate-x-1/2 overflow-hidden rounded-full border border-accent/50 bg-[#12141c]/90 px-3 py-1 font-display text-xs font-semibold uppercase tracking-[0.18em] text-accent shadow-[0_8px_24px_rgba(0,0,0,0.45)] landscape:top-[8.25rem] landscape:left-[40%]"
        >
          {/* fills gold toward the next overdrive */}
          <span
            aria-hidden
            className="absolute inset-y-0 left-0 bg-[#e8c84a]/30 transition-[width] duration-150"
            style={{ width: `${((hud?.overdrive ?? 0) > 0 ? 1 : (hud?.overdriveCharge ?? 0)) * 100}%` }}
          />
          <span className="relative">{hud?.combo}× combo</span>
        </p>
      )}
      <div className="pointer-events-auto absolute right-3 top-3 flex gap-1.5 sm:right-4">
        <button
          type="button"
          className="grid size-11 place-items-center rounded-lg border border-border bg-surface/90 backdrop-blur-sm"
          onClick={onMute}
          aria-label="Mute"
        >
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
        </button>
        <button
          type="button"
          className="grid size-11 place-items-center rounded-lg border border-border bg-surface/90 backdrop-blur-sm"
          onClick={onPause}
          aria-label="Pause"
        >
          {hud?.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </button>
      </div>
      <div className="absolute bottom-6 right-24 hidden text-center pointer-fine:sm:block">
        <div
          className={cn(
            "grid size-16 place-items-center rounded-full border px-2 font-display text-[11px] font-semibold uppercase tracking-wider",
            skillReady ? "border-accent text-fg" : "border-border text-muted",
          )}
        >
          {skillReady ? "Skill" : `${hud?.skillCd.toFixed(1)}s`}
        </div>
        <p className="mt-1 max-w-16 text-[10px] uppercase leading-tight tracking-wider text-muted">{mech.skill.name}</p>
      </div>
    </div>
  );
}

/**
 * Floating thumb stick. The base appears wherever the thumb lands inside the
 * catch zone (and follows the thumb if it slides past the rim, so reversing is
 * instant). Dead zone + response curve are applied in GameInput.
 */
function TouchStick({
  side,
  onMove,
  onTap,
  label,
}: {
  side: "left" | "right";
  onMove: (x: number, y: number) => void;
  /** A short, still touch (see isDashTap). */
  onTap?: () => void;
  label: string;
}) {
  const origin = useRef<{ x: number; y: number; id: number } | null>(null);
  const press = useRef({ x: 0, y: 0, t: 0 });
  const zoneRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const RADIUS = 40;
  const REACH = side === "left" ? 52 : 46;

  const placeBase = (clientX: number, clientY: number, active: boolean) => {
    const base = baseRef.current;
    const zone = zoneRef.current;
    if (!base || !zone) return;
    if (!active) {
      base.style.transform = "";
      base.dataset.active = "0";
      return;
    }
    const zr = zone.getBoundingClientRect();
    const br = base.offsetParent?.getBoundingClientRect();
    if (!br) return;
    // base is positioned by its rest spot; translate it so its centre sits under the thumb
    const restX = base.offsetLeft + base.offsetWidth / 2 + br.left;
    const restY = base.offsetTop + base.offsetHeight / 2 + br.top;
    const cx = Math.max(zr.left + 8, Math.min(zr.right - 8, clientX));
    const cy = Math.max(zr.top + 8, Math.min(zr.bottom - 8, clientY));
    base.style.transform = `translate(${cx - restX}px, ${cy - restY}px)`;
    base.dataset.active = "1";
  };
  const setKnob = (nx: number, ny: number) => {
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${nx * RADIUS}px, ${ny * RADIUS}px)`;
    }
  };
  const release = (e?: React.PointerEvent) => {
    if (e && origin.current && origin.current.id !== e.pointerId) return;
    origin.current = null;
    onMove(0, 0);
    setKnob(0, 0);
    placeBase(0, 0, false);
  };

  return (
    <>
      {/* Generous invisible catch-zone: thumb can land anywhere here, not just on the graphic. */}
      <div
        ref={zoneRef}
        data-testid={`touch-${side}`}
        className={cn(
          "absolute bottom-0 hidden h-[46%] w-[50%] touch-none select-none pointer-coarse:block",
          side === "left" ? "left-0" : "right-0",
        )}
        onPointerDown={(e) => {
          if (origin.current) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          origin.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          press.current = { x: e.clientX, y: e.clientY, t: performance.now() };
          placeBase(e.clientX, e.clientY, true);
        }}
        onPointerMove={(e) => {
          const o = origin.current;
          if (!o || o.id !== e.pointerId) return;
          let dx = e.clientX - o.x;
          let dy = e.clientY - o.y;
          const d = Math.hypot(dx, dy);
          if (d > REACH) {
            // drag the base along behind the thumb
            o.x = e.clientX - (dx / d) * REACH;
            o.y = e.clientY - (dy / d) * REACH;
            placeBase(o.x, o.y, true);
            dx = e.clientX - o.x;
            dy = e.clientY - o.y;
          }
          const nx = dx / REACH;
          const ny = dy / REACH;
          onMove(nx, ny);
          setKnob(nx, ny);
        }}
        onPointerUp={(e) => {
          const p = press.current;
          const mine = origin.current?.id === e.pointerId;
          release(e);
          if (mine && isDashTap(performance.now() - p.t, Math.hypot(e.clientX - p.x, e.clientY - p.y))) onTap?.();
        }}
        onPointerCancel={release}
        onLostPointerCapture={release}
      />
      {/* Visible joystick: rests in the corner, jumps to the thumb while held. */}
      <div
        ref={baseRef}
        data-active="0"
        className={cn(
          "pointer-events-none absolute bottom-8 hidden size-24 place-items-center rounded-full border border-border/60 bg-surface/30 opacity-60 transition-opacity duration-150 data-[active=1]:opacity-100 pointer-coarse:grid",
          side === "left" ? "left-8" : "right-8",
        )}
        aria-hidden="true"
      >
        <div className="pointer-events-none absolute size-2 rounded-full bg-muted/50" />
        <span className="pointer-events-none absolute -top-5 whitespace-nowrap font-display text-[10px] font-semibold uppercase tracking-wider text-muted/80">
          {label}
        </span>
        <div
          ref={knobRef}
          className={cn(
            "pointer-events-none size-11 rounded-full border bg-elevated/90 shadow-lg",
            side === "left" ? "border-accent/70" : "border-legend/70",
          )}
        />
      </div>
    </>
  );
}

function TouchPad({ input, hud, mechId }: { input: GameInput; hud: HudState | null; mechId: MechId }) {
  const mech = MECH_MAP[mechId];
  const ready = (hud?.skillCd ?? 0) <= 0;
  const frac = hud && hud.skillMax > 0 ? Math.max(0, 1 - hud.skillCd / hud.skillMax) : 1;
  return (
    <>
      <TouchStick side="left" label="Move" onMove={(x, y) => input.setLeftStick(x, y)} />
      <TouchStick
        side="right"
        label="Aim · tap to dash"
        onMove={(x, y) => input.setRightStick(x, y)}
        onTap={() => {
          input.dashTap = true;
        }}
      />
      <button
        type="button"
        data-testid="skill-btn"
        aria-label={ready ? mech.skill.name : `${mech.skill.name} cooling down`}
        className={cn(
          "absolute bottom-[calc(46%+0.75rem)] right-[max(1.25rem,env(safe-area-inset-right))] hidden size-16 place-items-center rounded-full border bg-surface/80 font-display text-[10px] font-semibold uppercase leading-tight tracking-wider pointer-coarse:grid",
          "landscape:bottom-[max(6.5rem,env(safe-area-inset-bottom))] landscape:right-[max(12rem,calc(env(safe-area-inset-right)+9rem))]",
          ready ? "border-accent text-fg" : "border-border text-muted",
        )}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          input.skillTap = true;
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0.5 rounded-full"
          style={{ background: `conic-gradient(var(--color-accent) ${frac * 360}deg, transparent 0)` , opacity: 0.85 }}
        />
        <span className="pointer-events-none absolute inset-1.5 rounded-full bg-surface" />
        <span className="relative px-1 text-center">{ready ? "Skill" : `${hud?.skillCd.toFixed(1)}`}</span>
      </button>
    </>
  );
}

const SQUAD_ICONS: Record<SquadOrder, typeof Crosshair> = { focus: Crosshair, spread: Expand, regroup: Shield };

/**
 * Wingman command buttons (Focus / Spread / Regroup). Phones: a thumb-safe
 * column above the move stick (a row above the resting stick in landscape).
 * Desktop: a row bottom-left with the 1 / 2 / 3 keys shown.
 */
function SquadBar({ input, hud }: { input: GameInput; hud: HudState | null }) {
  const active = hud?.squad ?? "focus";
  const hint = !!hud?.squadHint;
  return (
    <div
      data-testid="squad-bar"
      role="group"
      aria-label="Wingman orders"
      className={cn(
        "pointer-events-auto absolute bottom-6 left-4 z-10 flex flex-row gap-2",
        "pointer-coarse:bottom-[calc(46%+0.75rem)] pointer-coarse:left-[max(0.75rem,env(safe-area-inset-left))] pointer-coarse:flex-col",
        "pointer-coarse:landscape:bottom-[10rem] pointer-coarse:landscape:flex-row",
      )}
    >
      {SQUAD_ORDERS.map((o) => {
        const Icon = SQUAD_ICONS[o.id];
        const on = active === o.id;
        return (
          <button
            key={o.id}
            type="button"
            data-squad={o.id}
            aria-pressed={on}
            aria-label={`${o.name}: ${o.desc}`}
            title={`${o.name} (${o.key}) \u2014 ${o.desc}`}
            className={cn(
              "relative grid h-11 w-[3.25rem] place-items-center rounded-lg border bg-surface/85 font-display text-[9px] font-semibold uppercase leading-none tracking-wider backdrop-blur-sm transition-colors pointer-fine:w-auto pointer-fine:grid-flow-col pointer-fine:gap-1.5 pointer-fine:px-3",
              on
                ? "border-squad bg-squad/15 text-squad shadow-[0_0_14px_rgba(127,232,255,0.35)]"
                : "border-border text-muted hover:border-squad/60",
              hint && !on && "animate-pulse border-squad/50",
            )}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              input.squadTap = o.id;
            }}
          >
            <Icon className="size-4" aria-hidden />
            <span>{o.name}</span>
            <kbd className="absolute -right-1 -top-1 hidden rounded bg-elevated px-1 font-mono text-[9px] text-subtle pointer-fine:block">
              {o.key}
            </kbd>
          </button>
        );
      })}
    </div>
  );
}

const BRIEF: { icon: typeof Crosshair; title: string; text: string }[] = [
  { icon: Move, title: "Move with your left thumb", text: "Guns fire themselves. Park and artillery finds you." },
  { icon: ChevronsRight, title: "Tap the right side to dash", text: "Nothing can hit you mid-dash. Drag there to aim instead." },
  { icon: Zap, title: "Fly close to enemy fire", text: "Near misses and kills charge Overdrive. Getting hit drains it." },
];

/** First-run card. The fight is frozen until it is dismissed. */
function ControlsBrief({ onHold }: { onHold: (v: boolean) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let first = true;
    try {
      first = localStorage.getItem("wp-controls-briefed-3") !== "1";
    } catch {
      /* private mode */
    }
    setOpen(first);
    onHold(first);
  }, [onHold]);
  if (!open) return null;
  const dismiss = () => {
    try {
      localStorage.setItem("wp-controls-briefed-3", "1");
    } catch {
      /* private mode */
    }
    setOpen(false);
    onHold(false);
  };
  return (
    <div className="pointer-events-auto absolute inset-0 z-20 grid place-items-center bg-bg/60 p-4" data-testid="controls-brief">
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-5">
        <ul className="space-y-4">
          {BRIEF.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-lg border border-squad/40 bg-squad/10 text-squad">
                <Icon className="size-5" aria-hidden />
              </span>
              <span>
                <span className="block font-display text-lg font-semibold leading-tight">{title}</span>
                <span className="block text-sm leading-snug text-muted">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <button type="button" onClick={dismiss} className="mt-5 min-h-12 w-full rounded-lg bg-accent font-bold text-accent-fg">
          Got it
        </button>
      </div>
    </div>
  );
}

function LevelUp({
  choices,
  owned,
  onPick,
}: {
  choices: PerkId[];
  owned: Partial<Record<PerkId, number>>;
  onPick: (id: PerkId) => void;
}) {
  // the cards arrive mid-fight: ignore taps that were already on their way to the sticks
  const shownAt = useRef(performance.now());
  return (
    <div className="absolute inset-0 z-10 grid place-items-center overflow-y-auto bg-bg/80 p-4 backdrop-blur-sm landscape:p-3">
      <div className="w-full max-w-3xl">
        <h2 className="mb-4 text-center font-display text-3xl font-semibold landscape:mb-3 landscape:text-2xl">Choose an upgrade</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {choices.map((id) => {
            const p = PERK_MAP[id];
            const rank = owned[id] ?? 0;
            const evo = evolutionFor(id, owned);
            const completes = !!evo?.completes;
            return (
              <button
                key={id}
                type="button"
                data-perk={id}
                onClick={() => {
                  if (performance.now() - shownAt.current < 300) return;
                  onPick(id);
                }}
                className={cn(
                  "min-h-24 rounded-xl border bg-gradient-to-b from-elevated to-surface p-4 text-left transition-colors active:border-accent sm:min-h-28",
                  completes ? "border-[#ffd166] shadow-[0_0_24px_rgba(255,209,102,0.25)]" : "border-border hover:border-accent",
                )}
              >
                <span className="flex items-start gap-3">
                  <span
                    className={cn(
                      "grid size-12 shrink-0 place-items-center rounded-lg border",
                      completes ? "border-[#ffd166]/60 bg-[#ffd166]/15 text-[#ffd166]" : "border-squad/35 bg-squad/10 text-squad",
                    )}
                  >
                    <PerkIcon id={id} className="size-6" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-display text-xl font-semibold leading-tight">{p.name}</span>
                      <span className="flex shrink-0 gap-1" role="img" aria-label={`Rank ${rank + 1} of ${p.max}`}>
                        {Array.from({ length: p.max }, (_, i) => (
                          <span
                            key={i}
                            className={cn("size-2 rounded-full", i < rank ? "bg-squad" : i === rank ? "bg-squad/45 ring-1 ring-squad" : "bg-fg/15")}
                          />
                        ))}
                      </span>
                    </span>
                    <span className="mt-1 block text-sm leading-snug text-muted">{p.desc}</span>
                  </span>
                </span>
                {evo && !evo.owned && (
                  <span
                    data-testid="evo-hint"
                    className={cn("mt-3 block border-t border-border pt-2 text-xs leading-snug", completes ? "text-[#ffd166]" : "text-muted")}
                  >
                    <span className="font-semibold text-[#ffd166]">{completes ? `Evolves now: ${evo.evo.name}. ` : `${evo.evo.name}: `}</span>
                    {completes ? evo.evo.desc : evo.parts.map((x) => `${PERK_MAP[x.perk].name} ${x.have}/${x.need}`).join(" + ")}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PauseMenu({
  onResume,
  onQuit,
  muted,
  setMuted,
}: {
  onResume: () => void;
  onQuit: () => void;
  muted: boolean;
  setMuted: (v: boolean) => void;
}) {
  return (
    <div className="absolute inset-0 z-10 grid place-items-center bg-bg/70 p-4">
      <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-xl border border-border bg-surface p-6">
        <h2 className="font-display text-2xl font-semibold">Paused</h2>
        <p className="mt-2 text-sm text-muted">The horde holds. Aborting ends this run.</p>
        <AudioSettings className="mt-5" muted={muted} setMuted={setMuted} />
        <GraphicsToggle className="mt-4" />
        <AimAssistToggle className="mt-4" />
        <HapticsToggle className="mt-4" />
        <div className="mt-5 flex flex-col gap-2">
          <Button onClick={onResume}>Resume</Button>
          <Button variant="secondary" onClick={onQuit}>
            Abort run
          </Button>
        </div>
        <BuildStamp className="mt-4 text-center text-[11px] text-muted" />
      </div>
    </div>
  );
}

function Results({
  outcome,
  onMenu,
  onHangar,
  onAgain,
}: {
  outcome: Outcome;
  onMenu: () => void;
  onHangar: () => void;
  onAgain: () => void;
}) {
  const { result, payout, tower } = outcome;
  const save = useSave();
  const mech = MECH_MAP[save.selected];
  const goal = nextGoal(save.credits, save.unlocked);
  const t = Math.floor(result.time);
  const [ad, setAd] = useState<"idle" | "playing" | "failed">("idle");
  const [bonus, setBonus] = useState<RunPayout | null>(null);
  const adsLeft = extractAdsLeftToday();
  const offer2x = !tower && canDoubleExtract(result) && !bonus;
  const title = tower
    ? `${tower.cleared} floor${tower.cleared === 1 ? "" : "s"} cleared${tower.best ? " · new best" : ""}`
    : result.survived
      ? "Mission complete"
      : "Mission failed";
  const stats: { label: string; value: string }[] = tower
    ? []
    : [
        { label: "Time", value: `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}` },
        { label: payout.bestKills ? "Kills · best yet" : "Kills", value: `${result.kills}` },
        { label: "Level", value: `${result.level}` },
        { label: "Bosses", value: `${result.bossKills ?? 0}` },
        ...(result.mode === "sortie"
          ? [
              { label: "Sector", value: `${result.sector ?? 1}/3` },
              { label: "Uplinks", value: `${result.uplinks ?? 0}/3` },
            ]
          : []),
      ];
  return (
    <div className="flex h-full min-h-0 flex-col bg-bg" data-testid="results">
      <div className="flex min-h-0 flex-1 flex-col landscape:flex-row">
        <div className="relative h-[38vh] min-h-48 shrink-0 overflow-hidden border-b border-border bg-surface landscape:h-auto landscape:w-[42%] landscape:border-b-0 landscape:border-r">
          <MechPortrait id={mech.id} className="h-full w-full" />
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-bg via-bg/80 to-transparent px-5 pb-4 pt-16">
            <p className="font-display text-[11px] font-semibold uppercase tracking-[0.24em] text-muted">
              {outcome.label} · {mech.role}
            </p>
            <h2 className="font-display text-4xl font-semibold leading-none">{title}</h2>
            <p className="mt-1 text-sm text-muted">{mech.name}</p>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
          <div className="rounded-lg border border-legend/40 bg-gradient-to-b from-elevated to-surface p-3 text-sm" data-testid="payout">
            <p className="font-display text-[11px] font-semibold uppercase tracking-[0.22em] text-legend">Rewards</p>
            <p className="mt-1 font-medium">
              <RewardLine reward={{ credits: payout.credits, cores: payout.cores, shards: payout.shards, keys: payout.keys }} />
            </p>
            {bonus && (
              <p className="mt-1 text-legend" data-testid="extract-bonus">
                2× extract bonus: <RewardLine reward={{ credits: bonus.credits, shards: bonus.shards, keys: bonus.keys }} />
              </p>
            )}
          </div>
          {goal && (
            <button
              type="button"
              onClick={onHangar}
              data-testid="next-goal"
              className={cn(
                "rounded-lg border p-3 text-left",
                goal.ready ? "border-squad bg-squad/10" : "border-border bg-surface",
              )}
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-display text-lg font-semibold leading-tight">
                  {goal.ready ? `${goal.name} is ready to unlock` : `Next mech: ${goal.name}`}
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted">
                  {Math.min(save.credits, goal.cost)}/{goal.cost}
                </span>
              </span>
              <span className="mt-2 block h-2 overflow-hidden rounded-full bg-elevated">
                <span className="block h-full rounded-full bg-squad" style={{ width: `${goal.frac * 100}%` }} />
              </span>
              <span className="mt-1.5 block text-xs text-muted">
                {goal.ready ? "Tap to open the Hangar." : `${goal.cost - save.credits} credits to go.`}
              </span>
            </button>
          )}
          {stats.length > 0 && (
            <dl className="grid grid-cols-3 gap-2">
              {stats.map((s) => (
                <div key={s.label} className="flex min-h-14 flex-col justify-center rounded-lg border border-border bg-surface px-3 py-2">
                  <Stat label={s.label} value={s.value} />
                </div>
              ))}
            </dl>
          )}
          {offer2x && rewardedAdAvailable() && (
            <div className="rounded-lg border border-legend/50 bg-elevated p-3">
              <button
                type="button"
                data-testid="extract-2x"
                disabled={adsLeft <= 0 || ad === "playing"}
                onClick={async () => {
                  setAd("playing");
                  const ok = await showRewardedAd();
                  const extra = ok ? doubleExtractLoot(result) : null;
                  setBonus(extra);
                  setAd(extra ? "idle" : "failed");
                }}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-legend/90 px-3 text-sm font-semibold text-bg disabled:opacity-40"
              >
                <PlayCircle className="size-4" />
                {ad === "playing" ? "Ad playing…" : adsLeft > 0 ? "Watch ad: extract with 2× loot" : "2× extract back tomorrow"}
              </button>
              <p className="mt-1 text-center text-[11px] text-muted">
                Optional. Doubles credits, keys and salvage (not cores). {adsLeft}/3 left today.
                {ad === "failed" ? " No reward this time." : ""}
              </p>
            </div>
          )}
          {result.evolutions && result.evolutions.length > 0 && (
            <p className="text-sm text-muted">
              Evolved: <span className="text-fg">{result.evolutions.join(", ")}</span>
            </p>
          )}
          {result.loot.length > 0 && (
            <div>
              <p className="text-[11px] uppercase tracking-wider text-muted">Salvage (duplicates became shards)</p>
              <ul className="mt-1 space-y-1 text-sm">
                {result.loot.map((g) => (
                  <li key={g.id}>
                    <span className={rarityClass(g.rarity)}>{g.name}</span>
                    <span className="text-muted"> · {g.slot}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-border bg-surface px-4 py-3 landscape:grid-cols-3 landscape:py-2">
        <Button className="col-span-2 min-h-12 landscape:col-span-1" onClick={onAgain} data-testid="again">
          Retry
        </Button>
        <Button className="min-h-12" variant="secondary" onClick={onHangar} data-testid="to-hangar">
          Hangar
        </Button>
        <Button className="min-h-12" variant="secondary" onClick={onMenu} data-testid="to-menu">
          Main menu
        </Button>
      </div>
      <BuildStamp className="shrink-0 border-t border-border bg-surface px-4 py-1.5 text-center text-[11px] text-muted" />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wider text-muted">{label}</dt>
      <dd className="font-display text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
