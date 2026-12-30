import { cn } from "@/lib/cn";
import { hpTone } from "@/lib/dm/gm-tracker-logic";

// A hero's hit points as a bar on the TV, the temporary ones behind their own
// in the blue the sheet gives them (SheetParts.tsx HpBar).
export function TvHpBar({ health, tones, className }: { health: { current: number; max: number; temp: number }; tones: Record<ReturnType<typeof hpTone>, string>; className: string }) {
  const span = Math.max(1, health.max + health.temp);
  const width = (value: number) => `${Math.max(0, Math.min(100, (value / span) * 100))}%`;
  const part = "transition-[width,background-color] duration-[420ms] ease-settle";
  return (
    <span className={className} aria-hidden="true">
      <span className={cn(part, tones[hpTone(health)])} style={{ width: width(health.current) }} />
      {health.temp ? <span className={cn(part, "bg-sky-300")} style={{ width: width(health.temp) }} /> : null}
    </span>
  );
}
