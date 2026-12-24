"use client";

import { Eye, EyeOff } from "lucide-react";
import { useCallback, useMemo, useRef } from "react";
import { SessionBanner, bannerButtonClass } from "@/app/campaigns/[campaignId]/SessionBanner";
import { appConfirm } from "@/components/ui/ConfirmDialog";
import { Tooltip } from "@/components/ui/Tooltip";
import { cn } from "@/lib/cn";
import { useT } from "@/lib/locale";
import { ui } from "@/lib/ui";

// The spoiler shield (shieldCaps in src/lib/dm/viewer.ts): one switch for
// whoever set up a table the AI narrates and plays at it too. The server
// stops sending what the party does not know, to every screen of theirs, so
// nothing here hides anything; it only asks, and shows which way it stands.
export type SpoilerControl = { on: boolean; onToggle: () => void };

export function useSpoilerShield({
  campaignId,
  offered,
  on,
  onError,
}: {
  campaignId: string;
  offered: boolean;
  on: boolean;
  onError: (message: string) => void;
}): SpoilerControl | undefined {
  const t = useT();
  const busy = useRef(false);
  const onToggle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      if (on) {
        // A spoiler read cannot be unread: the shield never comes down on one press.
        const show = await appConfirm(t("You will then see everything only the Game Master is meant to know."), {
          title: t("Really show spoilers?"),
          actionLabel: t("Show spoilers"),
          stayLabel: t("Stay protected"),
          tone: "danger",
        });
        if (!show) return;
      }
      // The answer comes back over the stream (spoiler_shield_changed), as
      // it does on this member's other screens.
      const response = await fetch(`/api/campaigns/${campaignId}/spoiler-shield`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: !on }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as { error?: string } | null;
        onError(data?.error ?? t("Spoiler protection could not be changed. Try again."));
      }
    } catch {
      onError(t("Spoiler protection could not be changed. Try again."));
    } finally {
      busy.current = false;
    }
  }, [campaignId, on, onError, t]);
  return useMemo(() => (offered ? { on, onToggle: () => void onToggle() } : undefined), [offered, on, onToggle]);
}

// The switch in the header from sm up; a phone has it in its table menu.
export function SpoilerShieldButton({ control }: { control: SpoilerControl }) {
  const t = useT();
  const Icon = control.on ? EyeOff : Eye;
  return (
    <Tooltip
      content={
        control.on
          ? t("On: you see only what the party knows, here and on the TV. The GM still knows everything.")
          : t("Off: you also see what only the Game Master is meant to know.")
      }
      side="bottom"
    >
      <button
        type="button"
        role="switch"
        aria-checked={control.on}
        onClick={control.onToggle}
        data-spoiler-shield=""
        className={cn(ui.btnSmall, "hidden h-9 items-center gap-1.5 px-2 py-0 sm:inline-flex", control.on && "border-amber-400/70 text-amber-100")}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        <span className="whitespace-nowrap">{t("Spoiler protection")}</span>
        {/* The menu rows' drawn switch, which reads its state from its parent. */}
        <span data-state={control.on ? "checked" : "unchecked"} className="inline-flex" aria-hidden="true">
          <span className="kit-switch shrink-0" data-menu-switch="">
            <span className="kit-switch-knob" />
          </span>
        </span>
      </button>
    </Tooltip>
  );
}

// While a shield that was up is down: said for as long as it lasts, with the
// way back, so nobody clicks on believing they are still protected.
export function SpoilersShownNotice({ onProtect }: { onProtect: () => void }) {
  const t = useT();
  return (
    <div role="status" className="relative shrink-0 px-3 py-1" data-spoilers-shown="">
      <SessionBanner
        glyph="system-lore"
        tone="blood"
        actions={
          <button type="button" onClick={onProtect} className={bannerButtonClass(true)}>
            {t("Protect me again")}
          </button>
        }
      >
        {t("Spoilers are showing right now.")}
      </SessionBanner>
    </div>
  );
}
