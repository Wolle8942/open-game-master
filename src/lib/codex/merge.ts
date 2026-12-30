import { announce } from "@/lib/codex/rename";
import { codexMarks, markKey, setCodexMark } from "@/lib/db/codex";
import { getDatabase, nowIso, parseJson } from "@/lib/db/core";
import { getNpcById, listDismissedMerges, listNpcs, mayBeAbsorbed, mergeNpcs, renameNpc, type Npc } from "@/lib/db/npcs";
import { getLocation, listLocations } from "@/lib/db/locations";
import { getWorldDoc, hasWorldDoc, saveWorldDoc } from "@/lib/db/world-forge";
import { normalizeName } from "@/lib/dm/entity-logic";
import { closePairs, isReviewError, pairKey, planMerge } from "@/lib/dm/entity-review-logic";
import { reviveRow, serializeRow, type SnapshotRow } from "@/lib/dm/rollback-logic";
import { publishEphemeral } from "@/lib/events";
import { textKey } from "@/lib/language/text-logic";
import { foldRef } from "@/lib/worldforge/fold-ref";
import { refOf } from "@/lib/worldforge/model";

// Two people of the Codex who are one ("Theo" and "Theodoric Lamb"),
// folded into one entry. db/npcs.ts mergeNpcs joins the two rows, their facts
// and their bonds; everything else that points at the absorbed row (the lines
// they spoke, the shop they keep, their figure in a fight, their World page)
// is moved here, so nothing at the table loses its face or its voice. All of
// it in one transaction, with every row it changed kept as it was, so a merge
// made by mistake is undone whole.

// Logs of what happened, and copies kept to put back: their ids stay as
// written. The marks and the World document are folded by their own rules.
export const NOT_MOVED: ReadonlySet<string> = new Set([
  "agent_activity",
  "campaign_events",
  "chapter_snapshots",
  "codex_marks",
  "codex_merges",
  "codex_renames",
  "dm_turns",
  "model_calls",
  "notifications",
  "npcs",
  "record_versions",
  "sheet_audit",
  "turn_changes",
  "turn_rows",
  "usage_events",
  "workshop_snapshots",
  "world_forge",
]);

export type Table = { name: string; key: string[]; text: string[] };

// Every table that belongs to a campaign and holds text, read from the
// database itself, so a table added later is covered the day it is.
export function campaignTables(): Table[] {
  const db = getDatabase();
  const names = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>;
  return names.flatMap(({ name }) => {
    const columns = db.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string; type: string; pk: number }>;
    const key = columns.filter((column) => column.pk).sort((a, b) => a.pk - b.pk).map((column) => column.name);
    const text = columns.filter((column) => /^TEXT/i.test(column.type) && column.name !== "campaign_id" && !key.includes(column.name)).map((column) => column.name);
    return key.length && columns.some((column) => column.name === "campaign_id") ? [{ name, key, text }] : [];
  });
}

export const quoted = (columns: string[]) => columns.map((column) => `"${column}"`);

export function rowsWhere(table: string, where: string, ...args: unknown[]): SnapshotRow[] {
  return (getDatabase().prepare(`SELECT * FROM "${table}" WHERE ${where}`).all(...args) as SnapshotRow[]).map(serializeRow);
}

// ---- what a merge changed ----

export type RowChange = {
  table: string;
  key: Record<string, unknown>;
  // The columns it changed, as they were and as it left them; `after` null
  // for a row it deleted, `before` then the whole row, and the other way
  // round for one it made.
  before: SnapshotRow | null;
  after: SnapshotRow | null;
};

const whereKey = (key: Record<string, unknown>) => quoted(Object.keys(key)).map((column) => `${column} = ?`).join(" AND ");

export function readRow(table: string, key: Record<string, unknown>): SnapshotRow | null {
  return rowsWhere(table, whereKey(key), ...Object.values(key))[0] ?? null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function changeOf(table: string, key: Record<string, unknown>, before: SnapshotRow | null, after: SnapshotRow | null): RowChange[] {
  if (!before || !after) {
    return before || after ? [{ table, key, before, after }] : [];
  }
  const columns = Object.keys(before).filter((column) => !same(before[column], after[column]));
  const pick = (row: SnapshotRow) => Object.fromEntries(columns.map((column) => [column, row[column]]));
  return columns.length ? [{ table, key, before: pick(before), after: pick(after) }] : [];
}

// ---- the merge ----

export type MergeRecord = { id: string; keepId: string; keepName: string; mergeName: string };
export type MergeDone = MergeRecord & { name: string };

// `keepId` is the entry whose name stays. `picture` is whose portrait stays
// where both have one.
export function mergePeople(input: { campaignId: string; keepId: string; mergeId: string; picture: "keep" | "merge"; userId: string }): { merge: MergeRecord } | { error: string } {
  const { campaignId } = input;
  const keep = getNpcById(input.keepId);
  const gone = getNpcById(input.mergeId);
  if (!keep || !gone || keep.id === gone.id || keep.campaignId !== campaignId || gone.campaignId !== campaignId) {
    return { error: "Pick two different people of this campaign." };
  }
  if (!mayBeAbsorbed(gone)) {
    return {
      error: mayBeAbsorbed(keep)
        ? `${gone.name} has travelled with the party as a companion, so theirs is the entry that has to stay. Keep that name instead.`
        : "Both have travelled with the party as companions, so they cannot be merged.",
    };
  }
  const plan = planMerge(keep, gone);
  if (isReviewError(plan)) {
    return { error: plan.error };
  }
  const db = getDatabase();
  const id = crypto.randomUUID();
  try {
    db.transaction(() => {
      const touched = new Map<string, { table: string; key: Record<string, unknown>; before: SnapshotRow | null }>();
      const hold = (table: Pick<Table, "name" | "key">, rows: SnapshotRow[]) => {
        for (const row of rows) {
          const key = Object.fromEntries(table.key.map((column) => [column, row[column]]));
          touched.set(`${table.name}:${JSON.stringify(key)}`, { table: table.name, key, before: row });
        }
      };
      const moving = campaignTables()
        .filter((table) => !NOT_MOVED.has(table.name) && table.text.length)
        .map((table) => ({ ...table, holds: quoted(table.text).map((column) => `instr(${column}, ?) > 0`).join(" OR ") }));
      for (const table of moving) {
        hold(table, rowsWhere(table.name, `campaign_id = ? AND (${table.holds})`, campaignId, ...table.text.map(() => gone.id)));
      }
      hold({ name: "npcs", key: ["id"] }, rowsWhere("npcs", `id IN (?, ?)`, keep.id, gone.id));
      hold({ name: "relationships", key: ["id"] }, rowsWhere("relationships", `campaign_id = ?`, campaignId));
      hold({ name: "world_facts", key: ["id"] }, rowsWhere("world_facts", `campaign_id = ? AND category = 'npc'`, campaignId));
      const markKeyOf = (npc: Npc) => ({ campaign_id: campaignId, kind: "person", subject_id: npc.id });
      for (const npc of [keep, gone]) {
        touched.set(`mark:${npc.id}`, { table: "codex_marks", key: markKeyOf(npc), before: readRow("codex_marks", markKeyOf(npc)) });
      }
      const worldKey = { campaign_id: campaignId };
      touched.set("world", { table: "world_forge", key: worldKey, before: readRow("world_forge", worldKey) });

      if (!mergeNpcs(campaignId, keep.id, gone.id, plan.aliases, input.picture)) {
        throw new Error("the two rows did not merge");
      }
      for (const table of moving) {
        const set = quoted(table.text).map((column) => `${column} = REPLACE(${column}, ?, ?)`).join(", ");
        // A row the keeper already has of its own (a unique pair) stays.
        db.prepare(`UPDATE OR IGNORE "${table.name}" SET ${set} WHERE campaign_id = ? AND (${table.holds})`).run(
          ...table.text.flatMap(() => [gone.id, keep.id]),
          campaignId,
          ...table.text.map(() => gone.id),
        );
      }
      const mark = codexMarks(campaignId).get(markKey("person", gone.id));
      if (mark) {
        if (mark.pinned) {
          setCodexMark(campaignId, "person", keep.id, { pinned: true });
        }
        db.prepare(`DELETE FROM codex_marks WHERE campaign_id = ? AND kind = 'person' AND subject_id = ?`).run(campaignId, gone.id);
      }
      if (hasWorldDoc(campaignId)) {
        saveWorldDoc(campaignId, foldRef(getWorldDoc(campaignId), refOf("npc", gone.id), refOf("npc", keep.id)));
      }

      const changes = [...touched.values()].flatMap(({ table, key, before }) => changeOf(table, key, before, readRow(table, key)));
      db.prepare(
        `INSERT INTO codex_merges (id, campaign_id, keep_id, keep_name, merge_name, rows_json, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, campaignId, keep.id, keep.name, gone.name, JSON.stringify(changes), input.userId, nowIso());
    })();
  } catch (error) {
    console.error(`[codex] ${campaignId}: merge failed (${error instanceof Error ? error.message : "error"})`);
    return { error: "The two could not be merged, and nothing was changed. Try again." };
  }
  announce(campaignId, [], true);
  return { merge: { id, keepId: keep.id, keepName: keep.name, mergeName: gone.name } };
}

// ---- its undo ----

type MergeRow = { id: string; campaign_id: string; keep_id: string; keep_name: string; merge_name: string; rows_json: string; undone_at: string | null };

const recordOf = (row: MergeRow): MergeRecord => ({ id: row.id, keepId: row.keep_id, keepName: row.keep_name, mergeName: row.merge_name });

// The newest merge into this person still standing: what the entry's Undo
// undoes. A later merge is undone before an earlier one.
export function latestMerge(campaignId: string, keepId: string): MergeRecord | null {
  const row = getDatabase()
    .prepare(`SELECT * FROM codex_merges WHERE campaign_id = ? AND keep_id = ? AND undone_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`)
    .get(campaignId, keepId) as MergeRow | undefined;
  return row ? recordOf(row) : null;
}

export function getMerge(campaignId: string, mergeId: string): MergeRecord | null {
  const row = getDatabase().prepare(`SELECT * FROM codex_merges WHERE id = ? AND campaign_id = ?`).get(mergeId, campaignId) as MergeRow | undefined;
  return row ? recordOf(row) : null;
}

// Two people again: every row the merge changed reads as it did, except what
// play changed since, which stays as it is (counted in `kept`).
export function undoMerge(campaignId: string, mergeId: string): { kept: number; keepName: string; mergeName: string } | { error: string } {
  const db = getDatabase();
  const row = db.prepare(`SELECT * FROM codex_merges WHERE id = ? AND campaign_id = ?`).get(mergeId, campaignId) as MergeRow | undefined;
  if (!row) {
    return { error: "That merge is not in this campaign." };
  }
  if (row.undone_at) {
    return { error: "That merge was already undone." };
  }
  if (latestMerge(campaignId, row.keep_id)?.id !== row.id) {
    return { error: "Undo the later merge into this entry first." };
  }
  const changes = parseJson<RowChange[]>(row.rows_json, []);
  if (changes.some((change) => change.table === "locations" && !change.after)) {
    return undoPlaceMerge(row, changes);
  }
  const keep = getNpcById(row.keep_id);
  if (!keep) {
    return { error: "That entry is gone, so the merge cannot be undone." };
  }
  const back = changes.find((change) => change.table === "npcs" && !change.after);
  const taken = listNpcs(campaignId).some((npc) => npc.id === back?.key.id || (npc.id !== keep.id && normalizeName(npc.name) === normalizeName(row.merge_name)));
  if (!back || taken) {
    return { error: `${row.merge_name} is in the campaign again, so the merge cannot be undone.` };
  }
  let kept = 0;
  try {
    db.transaction(() => {
      // Rows the merge deleted come back last: a bond's old name is free only
      // once the bond that took it has its own back.
      for (const change of [...changes].sort((a, b) => Number(!a.after) - Number(!b.after))) {
        kept += restore(change) ? 0 : 1;
      }
      // Whatever they were called since, the name that is somebody's own
      // again is no longer another name of the one who stayed.
      const now = getNpcById(keep.id);
      const others = now?.aliases.filter((alias) => normalizeName(alias) !== normalizeName(row.merge_name));
      if (now && others && others.length !== now.aliases.length) {
        renameNpc(now.id, now.name, others);
      }
      // The rows are written back; only the line that says so stays.
      db.prepare(`UPDATE codex_merges SET undone_at = ?, rows_json = '[]' WHERE id = ?`).run(nowIso(), row.id);
    })();
  } catch (error) {
    console.error(`[codex] ${campaignId}: undoing a merge failed (${error instanceof Error ? error.message : "error"})`);
    return { error: "The undo could not be written, and nothing was changed. Try again." };
  }
  announce(campaignId, [], true);
  return { kept, keepName: row.keep_name, mergeName: row.merge_name };
}

// Two places again (merge-places.ts made them one).
function undoPlaceMerge(row: MergeRow, changes: RowChange[]): { kept: number; keepName: string; mergeName: string } | { error: string } {
  const db = getDatabase();
  const campaignId = row.campaign_id;
  const back = changes.find((change) => change.table === "locations" && !change.after)!;
  const goneId = String(back.key.id);
  const places = listLocations(campaignId);
  if (!places.some((place) => place.id === row.keep_id)) {
    return { error: "That entry is gone, so the merge cannot be undone." };
  }
  if (places.some((place) => place.id === goneId || (place.id !== row.keep_id && textKey(place.name) === textKey(row.merge_name)))) {
    return { error: `${row.merge_name} is in the campaign again, so the merge cannot be undone.` };
  }
  let kept = 0;
  try {
    db.transaction(() => {
      for (const change of [...changes].sort((a, b) => Number(!a.after) - Number(!b.after))) {
        kept += restore(change) ? 0 : 1;
      }
      const now = getLocation(row.keep_id)!;
      const others = now.aliases.filter((alias) => textKey(alias) !== textKey(row.merge_name));
      if (others.length !== now.aliases.length) {
        db.prepare(`UPDATE locations SET aliases_json = ? WHERE id = ?`).run(JSON.stringify(others), now.id);
      }
      // The party stands in one place. Where it walked on since the merge, that
      // is where it stays, whatever the two rows said then.
      const standing = listLocations(campaignId).filter((place) => place.isCurrent);
      if (standing.length > 1) {
        db.prepare(`UPDATE locations SET is_current = 0 WHERE id = ?`).run(goneId);
      }
      db.prepare(`UPDATE codex_merges SET undone_at = ?, rows_json = '[]' WHERE id = ?`).run(nowIso(), row.id);
    })();
  } catch (error) {
    console.error(`[codex] ${campaignId}: undoing a merge of places failed (${error instanceof Error ? error.message : "error"})`);
    return { error: "The undo could not be written, and nothing was changed. Try again." };
  }
  announce(campaignId, [], true);
  publishEphemeral(campaignId, "region_updated", {});
  return { kept, keepName: row.keep_name, mergeName: row.merge_name };
}

// Every write names a table and columns the merge itself read from the
// schema; false when something changed since stands in the way.
function restore(change: RowChange): boolean {
  const db = getDatabase();
  const current = readRow(change.table, change.key);
  const args = Object.values(change.key);
  if (!change.before) {
    if (current && same(current, change.after)) {
      db.prepare(`DELETE FROM "${change.table}" WHERE ${whereKey(change.key)}`).run(...args);
      return true;
    }
    return !current;
  }
  const before = reviveRow(change.before);
  if (!change.after) {
    if (current) {
      return false;
    }
    const columns = Object.keys(before);
    const values = Object.values(before);
    return db.prepare(`INSERT OR IGNORE INTO "${change.table}" (${quoted(columns).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...values).changes > 0;
  }
  const { after } = change;
  if (!current) {
    return false;
  }
  const columns = Object.keys(before).filter((column) => same(current[column], after[column]));
  if (columns.length) {
    db.prepare(`UPDATE OR IGNORE "${change.table}" SET ${quoted(columns).map((column) => `${column} = ?`).join(", ")} WHERE ${whereKey(change.key)}`).run(...columns.map((column) => before[column]), ...args);
  }
  // The row's own clock moves with any edit and says nothing by itself.
  return Object.keys(before).every((column) => column === "updated_at" || columns.includes(column));
}

// ---- who might be one person ----

export type MergeSuggestion = { a: { id: string; name: string }; b: { id: string; name: string } };

// The close names among the people a seat's Codex lists. A seat that may not
// read what else somebody is called is shown only pairs whose own names are
// close, so no alias gives a secret away.
export function mergeSuggestions(campaignId: string, listed: ReadonlySet<string>, aliases: boolean): MergeSuggestion[] {
  const dismissed = new Set(listDismissedMerges(campaignId));
  return closePairs(listNpcs(campaignId).filter((npc) => listed.has(npc.id)), { aliases })
    .filter(([a, b]) => !dismissed.has(pairKey(a.name, b.name)))
    .map(([a, b]) => ({ a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name } }));
}
