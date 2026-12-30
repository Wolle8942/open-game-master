import { announce } from "@/lib/codex/rename";
import { NOT_MOVED, campaignTables, changeOf, quoted, readRow, rowsWhere, type MergeRecord, type MergeSuggestion, type Table } from "@/lib/codex/merge";
import { codexMarks, markKey, setCodexMark } from "@/lib/db/codex";
import { getDatabase, nowIso, parseJson } from "@/lib/db/core";
import { getLatestAiTurnState } from "@/lib/db/dm-turns";
import { KEPT_MAPS_MAX, getLocation, listLocations, withNewNames, type CampaignLocation } from "@/lib/db/locations";
import { listDismissedMerges } from "@/lib/db/npcs";
import { getWorldDoc, hasWorldDoc, saveWorldDoc } from "@/lib/db/world-forge";
import { mergeAliases } from "@/lib/dm/entity-logic";
import { pairKey } from "@/lib/dm/entity-review-logic";
import type { SnapshotRow } from "@/lib/dm/rollback-logic";
import { publishEphemeral } from "@/lib/events";
import { textKey } from "@/lib/language/text-logic";
import { samePlaceName } from "@/lib/overworld/place-name-logic";
import { translatedPlaceName } from "@/lib/overworld/place-name-pairs";
import { placeTree } from "@/lib/overworld/places";
import { foldRef } from "@/lib/worldforge/fold-ref";
import { refOf } from "@/lib/worldforge/model";

// Two places of the Codex that are one ("Tiefwasser" and "Waterdeep"),
// folded into one entry as merge.ts folds two people: in one transaction,
// with every row it changed kept, so its Undo (merge.ts undoMerge) puts both
// back. Places are pointed at by id and, for ways out, parts, people and
// shops, by name; both are moved. Told prose stays as it was told.

// Where a place's name stands alone in a column of its own.
const NAME_COLUMNS: ReadonlyArray<readonly [table: string, column: string]> = [
  ["npcs", "location"],
  ["shops", "location_name"],
  ["crossings", "from_place"],
  ["crossings", "to_place"],
  ["regional_marks", "place"],
  ["dropped_items", "place"],
];
// And where it is a value inside JSON: the groups of a split party, what a
// person's state says of where they were cowed.
const NAME_JSON: ReadonlyArray<readonly [table: string, column: string]> = [
  ["campaigns", "party_json"],
  ["npcs", "state_json"],
];

// Every string that is the old name, whole, now the new one.
function renamedIn(value: unknown, from: string, to: string): unknown {
  if (typeof value === "string") return textKey(value) === from ? to : value;
  if (Array.isArray(value)) return value.map((entry) => renamedIn(entry, from, to));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, renamedIn(entry, from, to)]));
  }
  return value;
}

type StoredMap = { url?: string; kept?: Array<{ url: string }> } | null;

// The kept place's painted map stays; where it has none the other's is taken,
// and where both have one the other's is kept behind it with the older maps.
function foldMaps(keep: SnapshotRow, gone: SnapshotRow): { map: unknown; people: unknown } {
  const mine = parseJson<StoredMap>(keep.map_image_json as string | null, null);
  const theirs = parseJson<StoredMap>(gone.map_image_json as string | null, null);
  if (!theirs?.url) {
    return { map: keep.map_image_json, people: keep.map_people };
  }
  if (!mine?.url) {
    return { map: gone.map_image_json, people: gone.map_people };
  }
  const { kept: older = [], ...image } = theirs;
  const kept = [...(mine.kept ?? []), image as { url: string }, ...older].slice(0, KEPT_MAPS_MAX);
  return { map: JSON.stringify({ ...mine, kept }), people: keep.map_people };
}

// What was written of either, the kept place's words first.
function described(mine: string, theirs: string): string {
  const [one, other] = [mine.trim(), theirs.trim()];
  return !other || one.includes(other) ? mine : [one, other].filter(Boolean).join("\n\n").slice(0, 2_000);
}

// The bigger place the one that stays is part of afterwards: its own, or,
// where that was the one folded in, that one's.
function parentAfter(keep: CampaignLocation, gone: CampaignLocation, places: CampaignLocation[]): string | null {
  const tree = placeTree(places);
  if (!tree.descendantsOf(gone.id).includes(keep.id)) {
    return keep.parentName;
  }
  const above = tree.parentOf.get(gone.id);
  return places.find((place) => place.id === above)?.name ?? "";
}

export function mergePlaces(input: { campaignId: string; keepId: string; mergeId: string; userId: string }): { merge: MergeRecord } | { error: string } {
  const { campaignId } = input;
  const keep = getLocation(input.keepId);
  const gone = getLocation(input.mergeId);
  if (!keep || !gone || keep.id === gone.id || keep.campaignId !== campaignId || gone.campaignId !== campaignId) {
    return { error: "Pick two different places of this campaign." };
  }
  if (keep.realmId !== gone.realmId) {
    return { error: "The two lie in different realms, so they cannot be one place." };
  }
  // A reply being written holds the place the scene stands in by its id.
  if (getLatestAiTurnState(campaignId)?.inFlight) {
    return { error: "The storyteller is still answering. Merge the two once the reply is there." };
  }
  const db = getDatabase();
  const id = crypto.randomUUID();
  const goneKey = textKey(gone.name);
  try {
    db.transaction(() => {
      const touched = new Map<string, { table: string; key: Record<string, unknown>; before: SnapshotRow | null }>();
      const hold = (table: Pick<Table, "name" | "key">, rows: SnapshotRow[]) => {
        for (const row of rows) {
          const key = Object.fromEntries(table.key.map((column) => [column, row[column]]));
          const slot = `${table.name}:${JSON.stringify(key)}`;
          if (!touched.has(slot)) {
            touched.set(slot, { table: table.name, key, before: row });
          }
        }
      };
      const tables = campaignTables();
      const byName = new Map(tables.map((table) => [table.name, table]));

      // The places themselves, and every place that names the one folded in.
      const places = listLocations(campaignId);
      const parent = parentAfter(keep, gone, places);
      hold({ name: "locations", key: ["id"] }, rowsWhere("locations", `campaign_id = ?`, campaignId));
      const [mine, theirs] = [keep.id, gone.id].map((place) => rowsWhere("locations", `id = ?`, place)[0]);
      const repointed = (names: string[], self: string) => withNewNames([], names.map((name) => (textKey(name) === goneKey ? keep.name : name))).filter((name) => textKey(name) !== textKey(self));
      for (const place of places) {
        if (place.id === keep.id || place.id === gone.id) {
          continue;
        }
        if (place.connections.some((name) => textKey(name) === goneKey)) {
          db.prepare(`UPDATE locations SET connections_json = ? WHERE id = ?`).run(JSON.stringify(repointed(place.connections, place.name)), place.id);
        }
        if (place.parentName && textKey(place.parentName) === goneKey) {
          db.prepare(`UPDATE locations SET parent_name = ? WHERE id = ?`).run(keep.name, place.id);
        }
      }
      const map = foldMaps(mine, theirs);
      const stated = mine.state_json || (mine.state_history_json && mine.state_history_json !== "[]") ? mine : theirs;
      const aliases = [gone.name, ...gone.aliases].reduce((all, name) => (textKey(name) === textKey(keep.name) ? all : mergeAliases(all, name)), keep.aliases);
      db.prepare(`DELETE FROM locations WHERE id = ?`).run(gone.id);
      db.prepare(
        `UPDATE locations SET aliases_json = ?, layout_description = ?, connections_json = ?, visited = ?, is_current = ?, hidden = ?, parent_name = ?,
           map_image_json = ?, map_people = ?, prepared_map_id = ?, ambience_json = ?, state_json = ?, state_history_json = ?, updated_at = ? WHERE id = ?`,
      ).run(
        JSON.stringify(aliases),
        described(keep.layoutDescription, gone.layoutDescription),
        JSON.stringify(repointed([...keep.connections, ...gone.connections], keep.name)),
        Number(keep.visited || gone.visited),
        Number(keep.isCurrent || gone.isCurrent),
        Number(keep.hidden && gone.hidden),
        parent,
        map.map,
        map.people,
        keep.preparedMapId ?? gone.preparedMapId,
        mine.ambience_json || theirs.ambience_json,
        stated.state_json,
        stated.state_history_json,
        nowIso(),
        keep.id,
      );

      // The region map keeps one dot: that of the place that stays.
      for (const name of ["overworld_maps", "realms"]) {
        const table = byName.get(name)!;
        const rows = rowsWhere(name, `campaign_id = ? AND instr(anchors_json, ?) > 0`, campaignId, gone.id);
        hold(table, rows);
        for (const row of rows) {
          const { [gone.id]: spot, ...anchors } = parseJson<Record<string, unknown>>(row.anchors_json as string, {});
          const key = Object.fromEntries(table.key.map((column) => [column, row[column]]));
          db.prepare(`UPDATE "${name}" SET anchors_json = ? WHERE ${quoted(table.key).map((column) => `${column} = ?`).join(" AND ")}`).run(
            JSON.stringify(anchors[keep.id] ? anchors : { ...anchors, [keep.id]: spot }),
            ...Object.values(key),
          );
        }
      }

      // What points at it by id: passages, fights, shops, prepared scenes. The
      // campaign's own row is keyed by its id.
      const campaigns = { name: "campaigns", key: ["id"], text: (db.prepare(`PRAGMA table_info(campaigns)`).all() as Array<{ name: string; type: string }>).filter((column) => /^TEXT/i.test(column.type) && column.name !== "id").map((column) => column.name) };
      const moving = [campaigns, ...tables]
        .filter((table) => (!NOT_MOVED.has(table.name) || table.name === "dm_turns" || table.name === "npcs") && table.name !== "locations" && table.text.length)
        .map((table) => (table.name === "dm_turns" ? { ...table, text: ["location_id"] } : table));
      for (const table of moving) {
        const holds = quoted(table.text).map((column) => `instr(${column}, ?) > 0`).join(" OR ");
        const found = table.text.map(() => gone.id);
        const owner = table === campaigns ? "id" : "campaign_id";
        hold(table, rowsWhere(table.name, `${owner} = ? AND (${holds})`, campaignId, ...found));
        const set = quoted(table.text).map((column) => `${column} = REPLACE(${column}, ?, ?)`).join(", ");
        db.prepare(`UPDATE OR IGNORE "${table.name}" SET ${set} WHERE ${owner} = ? AND (${holds})`).run(...table.text.flatMap(() => [gone.id, keep.id]), campaignId, ...found);
      }

      // And by name.
      const rename = (name: string, column: string, after: (value: string) => string) => {
        const table = name === "campaigns" ? campaigns : byName.get(name)!;
        for (const row of rowsWhere(name, `${name === "campaigns" ? "id" : "campaign_id"} = ?`, campaignId)) {
          const value = row[column];
          const next = typeof value === "string" && value ? after(value) : value;
          if (next !== value) {
            hold(table, [row]);
            db.prepare(`UPDATE "${name}" SET "${column}" = ? WHERE ${quoted(table.key).map((one) => `${one} = ?`).join(" AND ")}`).run(next, ...table.key.map((one) => row[one]));
          }
        }
      };
      for (const [table, column] of NAME_COLUMNS) {
        rename(table, column, (value) => (textKey(value) === goneKey ? keep.name : value));
      }
      for (const [table, column] of NAME_JSON) {
        rename(table, column, (value) => {
          const read = parseJson<unknown>(value, null);
          const next = JSON.stringify(renamedIn(read, goneKey, keep.name));
          return read === null || next === JSON.stringify(read) ? value : next;
        });
      }

      for (const place of [keep, gone]) {
        const key = { campaign_id: campaignId, kind: "place", subject_id: place.id };
        touched.set(`mark:${place.id}`, { table: "codex_marks", key, before: readRow("codex_marks", key) });
      }
      const mark = codexMarks(campaignId).get(markKey("place", gone.id));
      if (mark) {
        if (mark.pinned || mark.shown) {
          setCodexMark(campaignId, "place", keep.id, { ...(mark.pinned ? { pinned: true } : {}), ...(mark.shown ? { shown: true } : {}) });
        }
        db.prepare(`DELETE FROM codex_marks WHERE campaign_id = ? AND kind = 'place' AND subject_id = ?`).run(campaignId, gone.id);
      }
      if (hasWorldDoc(campaignId)) {
        const key = { campaign_id: campaignId };
        touched.set("world", { table: "world_forge", key, before: readRow("world_forge", key) });
        saveWorldDoc(campaignId, foldRef(getWorldDoc(campaignId), refOf("location", gone.id), refOf("location", keep.id)));
      }

      const changes = [...touched.values()].flatMap(({ table, key, before }) => changeOf(table, key, before, readRow(table, key)));
      db.prepare(
        `INSERT INTO codex_merges (id, campaign_id, keep_id, keep_name, merge_name, rows_json, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, campaignId, keep.id, keep.name, gone.name, JSON.stringify(changes), input.userId, nowIso());
    })();
  } catch (error) {
    console.error(`[codex] ${campaignId}: merge of places failed (${error instanceof Error ? error.message : "error"})`);
    return { error: "The two could not be merged, and nothing was changed. Try again." };
  }
  announce(campaignId, [], true);
  publishEphemeral(campaignId, "region_updated", {});
  return { merge: { id, keepId: keep.id, keepName: keep.name, mergeName: gone.name } };
}

// A dismissed pair of places is kept beside the people's, under a key no two
// people make. (Without pairKey's NUL, which node:sqlite cuts a text at.)
export const placePairKey = (a: string, b: string) => `place:${pairKey(a, b).replace("\u0000", "|")}`;

// The places on this seat's Codex that may be one: two spellings of a name,
// or one name in two languages.
export function placeMergeSuggestions(campaignId: string, listed: ReadonlySet<string>): MergeSuggestion[] {
  const dismissed = new Set(listDismissedMerges(campaignId));
  const places = listLocations(campaignId).filter((place) => listed.has(place.id));
  return places.flatMap((a, index) =>
    places
      .slice(index + 1)
      .filter((b) => a.realmId === b.realmId && (samePlaceName(a.name, b.name) || translatedPlaceName(a.name, b.name)) && !dismissed.has(placePairKey(a.name, b.name)))
      .map((b) => ({ a: { id: a.id, name: a.name }, b: { id: b.id, name: b.name } })),
  );
}
