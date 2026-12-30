"use client";

import { Check, Merge } from "lucide-react";
import { useMemo, useState } from "react";
import { Sheet } from "@/components/ui/Sheet";
import { cn } from "@/lib/cn";
import { ui } from "@/lib/ui";
import { readWrite } from "@/lib/load-state";
import { useT } from "@/lib/locale";
import { compareNames, nameSearch } from "@/lib/language/text-logic";
import type { CodexEntry } from "@/lib/codex/codex-logic";
import type { MergeRecord } from "@/lib/codex/merge";
import { KitButton, PanelError } from "./PanelKit";

// Two Codex entries that are one person ("Theo" and "Theodoric Lamb"):
// who the other one is, then the name and the portrait that stay. Everything
// else of both is kept, and the merge can be undone. It names only people the
// reader's own Codex lists. Two places ("Tiefwasser" and "Waterdeep") are
// folded the same way, with the name alone to choose.

type Person = Pick<CodexEntry, "id" | "name" | "picture">;

export function CodexMergeDialog({
  campaignId,
  person,
  other: suggested,
  people,
  place = false,
  onClose,
  onDone,
}: {
  campaignId: string;
  person: Person;
  // The other half of a suggested pair; absent, the reader picks them.
  other?: Person;
  people: readonly Person[];
  // The entries are places.
  place?: boolean;
  onClose: () => void;
  onDone: (merge: MergeRecord) => void;
}) {
  const t = useT();
  const [other, setOther] = useState<Person | null>(suggested ?? null);
  const [query, setQuery] = useState("");
  // A full name says more than a short one: it is the one offered to stay.
  const [name, setName] = useState<string | null>(null);
  const [face, setFace] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const choices = useMemo(() => {
    const found = nameSearch(query);
    return people.filter((one) => one.id !== person.id && (!query.trim() || found(one.name) !== null)).sort((a, b) => compareNames(a.name, b.name));
  }, [people, person.id, query]);

  const pair = other ? [person, other] : [];
  const keep = pair.find((one) => one.id === name) ?? [...pair].sort((a, b) => b.name.length - a.name.length)[0];
  const gone = pair.find((one) => one !== keep);
  const pictured = pair.find((one) => one.id === face) ?? keep;

  async function merge() {
    if (!keep || !gone) return;
    setBusy(true);
    setError("");
    const sent = await readWrite<{ merge?: MergeRecord }>(
      t,
      fetch(`/api/campaigns/${campaignId}/codex/merge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "merge", ...(place ? { kind: "place" } : {}), keepId: keep.id, mergeId: gone.id, picture: pictured === gone ? "merge" : "keep" }),
      }),
      t("The two could not be merged, and nothing was changed. Try again."),
    );
    setBusy(false);
    if (sent.error !== null) {
      setError(sent.error);
    } else if (sent.payload?.merge) {
      onDone(sent.payload.merge);
    }
  }

  return (
    <Sheet open onOpenChange={(next) => (next ? null : onClose())} title={place ? t("Merge two places") : t("Merge two people")}>
      {!keep || !gone ? (
        <div className="reveal space-y-2.5">
          <p className="text-xs leading-5 text-stone-300">{place ? t("Which is the same place as {name}?", { name: person.name }) : t("Who is the same person as {name}?", { name: person.name })}</p>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search by name")}
            aria-label={t("Search by name")}
            className={cn(ui.input, "h-10 text-sm")}
          />
          {choices.length ? (
            <ul className="max-h-[50vh] space-y-1 overflow-y-auto" aria-label={place ? t("Places") : t("People")}>
              {choices.map((one) => (
                <li key={one.id}>
                  <button type="button" onClick={() => setOther(one)} className={cn(ui.cardHover, "motion-press flex min-h-12 w-full items-center gap-3 p-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/40")}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={one.picture} alt="" loading="lazy" className={cn("size-9 shrink-0 border border-amber-500/30 object-cover", place ? "rounded-lg" : "rounded-full")} />
                    <span className="min-w-0 truncate text-sm text-amber-100">{one.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-stone-400">{place ? t("No place by that name.") : t("Nobody by that name.")}</p>
          )}
        </div>
      ) : (
        <div className="reveal space-y-3">
          <Choice legend={t("Which name stays?")}>
            {pair.map((one) => (
              <Option key={one.id} group="codex-merge-name" checked={keep === one} onPick={() => setName(one.id)}>
                <span className="min-w-0 break-words text-sm text-amber-100">{one.name}</span>
              </Option>
            ))}
          </Choice>
          {place ? null : (
            <Choice legend={t("Which portrait stays?")}>
              {pair.map((one) => (
                <Option key={one.id} group="codex-merge-face" checked={pictured === one} onPick={() => setFace(one.id)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={one.picture} alt={t("Portrait of {name}", { name: one.name })} className="mx-auto size-24 rounded-full border border-amber-500/30 object-cover" />
                </Option>
              ))}
            </Choice>
          )}
          <p className="text-xs leading-5 text-stone-400">
            {place
              ? t("Everything inside both places, their maps and who is there are kept, and the story may go on using both names. You can undo this from the entry.")
              : t("Bonds, facts, spoken lines and voice are kept, and the story may go on using both names. You can undo this from the entry.")}
          </p>
          {error ? <PanelError>{error}</PanelError> : null}
          <div className="flex justify-end gap-1.5">
            <KitButton className="min-h-10" onClick={onClose}>
              {t("Cancel")}
            </KitButton>
            <KitButton tone="primary" className="min-h-10" onClick={() => void merge()} disabled={busy} busy={busy}>
              {busy ? null : <Merge className="size-3.5" aria-hidden="true" />} {t("Merge into one")}
            </KitButton>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function Choice({ legend, children }: { legend: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-xs text-stone-300">{legend}</legend>
      <div className="grid grid-cols-2 gap-2">{children}</div>
    </fieldset>
  );
}

function Option({ group, checked, onPick, children }: { group: string; checked: boolean; onPick: () => void; children: React.ReactNode }) {
  return (
    <label
      className={cn(
        "motion-press relative flex min-h-12 cursor-pointer items-center justify-center rounded-lg border p-2 text-center has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-amber-400/40",
        checked ? "border-amber-400/70 bg-amber-500/10" : "border-stone-700 bg-stone-950/40",
      )}
    >
      <input type="radio" name={group} checked={checked} onChange={onPick} className="sr-only" />
      {children}
      {checked ? <Check className="absolute right-1.5 top-1.5 size-3.5 text-amber-300" aria-hidden="true" /> : null}
    </label>
  );
}
