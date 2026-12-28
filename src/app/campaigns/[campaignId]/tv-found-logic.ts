// What somebody was just given, for the card on the TV (TvFound.tsx). Pure,
// so scripts/test-tv-mood.mjs loads it directly.
type Row = { id: string; characterId: string; kind: string; delta: Record<string, unknown>; seq: number; revertedAt?: string | null };

export type Find = { ids: string[]; seq: number; characterId: string; items: { name: string; qty: number }[] };

// What one hero took in one go is one card. Only what the story puts in
// somebody's hands: a purchase, a trade and a hero's own bookkeeping write
// other kinds of row, and nobody needs those announced across the room.
export function findsAfter(rows: readonly Row[], seq: number): Find[] {
  const finds: Find[] = [];
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    const name = typeof row.delta.name === "string" ? row.delta.name : "";
    if (row.kind !== "grant_item" || row.seq <= seq || row.revertedAt || !name) {
      continue;
    }
    const qty = Number(row.delta.qty) || 1;
    const same = finds.find((find) => find.characterId === row.characterId);
    if (same) {
      same.ids.push(row.id);
      same.seq = row.seq;
      same.items.push({ name, qty });
    } else {
      finds.push({ ids: [row.id], seq: row.seq, characterId: row.characterId, items: [{ name, qty }] });
    }
  }
  return finds;
}
