import { Bomb, Bot, Coins, Crosshair, Droplets, Expand, Flame, Gauge, Magnet, MoveUpRight, Radio, Rocket, Shield, ShieldPlus, Split, Swords, Telescope, Timer, Wind, Wrench, Zap, type LucideIcon } from "lucide-react";
import type { PerkId } from "@/game/types";

const ICONS: Record<PerkId, LucideIcon> = {
  overclock: Gauge,
  apcore: Swords,
  afterburner: Rocket,
  plating: ShieldPlus,
  magnet: Magnet,
  fork: Split,
  pierce: MoveUpRight,
  explosive: Bomb,
  repair: Wrench,
  crit: Crosshair,
  drone: Bot,
  vampire: Droplets,
  range: Telescope,
  haste: Timer,
  spread: Expand,
  thermal: Flame,
  barrier: Shield,
  momentum: Wind,
  echo: Radio,
  static: Zap,
  salvage: Coins,
};

export function PerkIcon({ id, className }: { id: PerkId; className?: string }) {
  const Icon = ICONS[id];
  return <Icon className={className} aria-hidden />;
}
