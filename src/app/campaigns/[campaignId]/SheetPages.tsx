"use client";

import { cn } from "@/lib/cn";
import { useT } from "@/lib/locale";

// A phone turns the character sheet's pages instead of scrolling one long
// one: on a column that narrow the whole sheet ran to a dozen screens. What
// belongs to which page is said where the blocks are drawn
// (CharacterSheetDialog.tsx); a tablet and a desktop show all of it at once.
export type SheetPage = "values" | "skills" | "magic" | "gear" | "person";

export function SheetPageTabs({ pages, value, onChange }: { pages: SheetPage[]; value: SheetPage; onChange: (page: SheetPage) => void }) {
  const t = useT();
  const label: Record<SheetPage, string> = {
    values: t("Stats", { context: "table.sheet.page" }),
    skills: t("Features", { context: "table.sheet.page" }),
    magic: t("Spells"),
    gear: t("Gear", { context: "table.sheet.page" }),
    person: t("Person"),
  };
  return (
    <div role="group" aria-label={t("Character sheet")} className="sheet-pages">
      {pages.map((page) => (
        <button key={page} type="button" aria-pressed={value === page} data-sheet-page={page} onClick={() => onChange(page)} className={cn("sheet-page", value === page && "sheet-page-on")}>
          {label[page]}
        </button>
      ))}
    </div>
  );
}
