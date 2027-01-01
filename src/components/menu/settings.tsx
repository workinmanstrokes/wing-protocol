import { useEffect, useState } from "react";
import { getQualityPref, setQualityPref, type QualityPref } from "@/game/render";
import { getAimAssistPref, setAimAssistPref, type AimAssistPref } from "@/game/aim";
import { Volume2, VolumeX } from "lucide-react";
import { gameAudio } from "@/game/audio";
import { buzz, getHaptics, hapticsSupported, setHaptics } from "@/game/haptics";
import { cn } from "@/lib/utils";

export function GraphicsToggle({ className }: { className?: string }) {
  const [pref, setPref] = useState<QualityPref>("auto");
  useEffect(() => setPref(getQualityPref()), []);
  const opts: { id: QualityPref; label: string }[] = [
    { id: "auto", label: "Auto" },
    { id: "high", label: "High" },
    { id: "low", label: "Low" },
  ];
  return (
    <div className={className}>
      <p className="text-[11px] uppercase tracking-wider text-muted">Graphics</p>
      <div
        role="radiogroup"
        aria-label="Graphics quality"
        className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-border bg-elevated p-1"
      >
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={pref === o.id}
            data-quality={o.id}
            onClick={() => {
              setPref(o.id);
              setQualityPref(o.id);
            }}
            className={cn("min-h-10 rounded-md text-sm font-semibold", pref === o.id ? "bg-accent text-accent-fg" : "text-muted")}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-muted">Auto starts on High and drops to Low if the frame rate dips.</p>
    </div>
  );
}

/** Vibration on/off. Hidden on devices that cannot vibrate. */
export function HapticsToggle({ className }: { className?: string }) {
  const [shown, setShown] = useState(false);
  const [on, setOn] = useState(true);
  useEffect(() => {
    setShown(hapticsSupported() && window.matchMedia("(pointer: coarse)").matches);
    setOn(getHaptics());
  }, []);
  if (!shown) return null;
  return (
    <div className={cn("flex items-center justify-between", className)}>
      <p className="text-[11px] uppercase tracking-wider text-muted">Vibration</p>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="Vibration"
        onClick={() => {
          setHaptics(!on);
          setOn(!on);
          buzz("level");
        }}
        className={cn(
          "min-h-11 min-w-16 rounded-md border px-3 text-sm font-semibold",
          on ? "border-accent text-fg" : "border-border text-muted",
        )}
      >
        {on ? "On" : "Off"}
      </button>
    </div>
  );
}

export function AimAssistToggle({ className }: { className?: string }) {
  const [pref, setPref] = useState<AimAssistPref>("off");
  useEffect(() => setPref(getAimAssistPref()), []);
  const opts: { id: AimAssistPref; label: string }[] = [
    { id: "off", label: "Off" },
    { id: "light", label: "Light" },
    { id: "auto", label: "Auto" },
  ];
  const help: Record<AimAssistPref, string> = {
    off: "You aim every shot yourself.",
    light: "You aim. Shots bend a little toward an enemy already near your crosshair.",
    auto: "Guns lock onto the nearest threat until you drag the aim stick. Easiest on a phone.",
  };
  return (
    <div className={className}>
      <p className="text-[11px] uppercase tracking-wider text-muted">Aim assist</p>
      <div
        role="radiogroup"
        aria-label="Aim assist"
        className="mt-1 grid grid-cols-3 gap-1 rounded-lg border border-border bg-elevated p-1"
      >
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={pref === o.id}
            data-aim-assist={o.id}
            onClick={() => {
              setPref(o.id);
              setAimAssistPref(o.id);
            }}
            className={cn("min-h-10 rounded-md text-sm font-semibold", pref === o.id ? "bg-accent text-accent-fg" : "text-muted")}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-muted">{help[pref]}</p>
    </div>
  );
}

function VolumeSlider({ label, id, value, onChange, disabled }: { label: string; id: string; value: number; onChange: (v: number) => void; disabled: boolean }) {
  return (
    <label className={cn("mt-2 flex items-center gap-3", disabled && "opacity-50")} htmlFor={id}>
      <span className="w-12 shrink-0 text-sm">{label}</span>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(value * 100)}
        disabled={disabled}
        data-volume={id}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        className="h-10 w-full cursor-pointer accent-[var(--color-accent,#7fd1ff)]"
      />
      <span className="w-9 shrink-0 text-right font-mono text-xs tabular-nums text-muted">{Math.round(value * 100)}</span>
    </label>
  );
}

/** Mute + music / SFX volume, saved locally. Shared by the main-menu settings and the pause menu. */
export function AudioSettings({ muted, setMuted, className }: { muted: boolean; setMuted: (v: boolean) => void; className?: string }) {
  const [music, setMusic] = useState(0.7);
  const [sfx, setSfx] = useState(0.85);
  const [audioStatus, setAudioStatus] = useState<{ loaded: number; total: number; failed: string[] } | null>(null);
  const refreshAudio = () => setAudioStatus(gameAudio.audioStatus());
  useEffect(() => {
    const p = gameAudio.getPrefs();
    setMusic(p.music);
    setSfx(p.sfx);
    refreshAudio();
  }, []);
  return (
    <div className={className}>
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wider text-muted">Audio</p>
        <button
          type="button"
          role="switch"
          aria-checked={!muted}
          aria-label="Sound"
          data-sfx="none"
          onClick={() => setMuted(!muted)}
          className={cn(
            "flex min-h-9 items-center gap-1.5 rounded-md border px-3 text-sm font-semibold",
            muted ? "border-border text-muted" : "border-accent text-fg",
          )}
        >
          {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          {muted ? "Muted" : "On"}
        </button>
      </div>
      <VolumeSlider
        label="Music"
        id="music"
        value={music}
        disabled={muted}
        onChange={(v) => {
          setMusic(v);
          gameAudio.setPrefs({ music: v });
        }}
      />
      <VolumeSlider
        label="SFX"
        id="sfx"
        value={sfx}
        disabled={muted}
        onChange={(v) => {
          setSfx(v);
          gameAudio.setPrefs({ sfx: v });
          gameAudio.ui("click");
        }}
      />
      {/* Sound check: verifies on a fresh phone/browser load whether the audio folder actually
        loaded, and retries the files that failed instead of staying silent. */}
      <p className="mt-2 text-[11px] text-muted" data-testid="audio-status">
        {audioStatus
          ? audioStatus.failed.length > 0
            ? `Audio: ${audioStatus.loaded}/${audioStatus.total} sounds loaded — ${audioStatus.failed.length} failed to load.`
            : `Audio: ${audioStatus.loaded}/${audioStatus.total} sounds loaded.`
          : "Audio: not started yet — tap anywhere to unlock sound."}
      </p>
      {audioStatus && audioStatus.failed.length > 0 && (
        <button
          type="button"
          data-testid="audio-retry"
          onClick={() => {
            gameAudio.retryFailed();
            setTimeout(refreshAudio, 1500);
          }}
          className="mt-2 min-h-10 rounded-md border border-border px-3 text-xs font-semibold text-fg"
        >
          Retry loading audio
        </button>
      )}
    </div>
  );
}
