// The maps a place has shown, for whoever runs the table to put one of them
// back. The event log already names every one (each map that arrives is
// published as location_map_ready with its whole record), also those from
// before this list existed, and no picture file goes while a row names it.
// So nothing is stored beside it; src/lib/ops/retention.ts keeps these events.
import { existsSync } from "node:fs";
import { getDatabase, parseJson } from "@/lib/db/core";
import { getLocation, listKeptMaps } from "@/lib/db/locations";
import { pictureFile } from "@/lib/dm/place-board";
import type { GeneratedImage } from "@/lib/types";
import { isGeneratedImagePath, isUploadedImagePath } from "@/lib/uploads";

// `at`: when the place first showed it, or null for one the log does not
// know (a campaign brought in from a file).
export type MapVersion = { image: GeneratedImage; at: string | null };

// Newest first, by when each was first shown, so switching moves none.
export function listMapVersions(campaignId: string, locationId: string): MapVersion[] {
  const rows = getDatabase()
    .prepare(
      `SELECT json_extract(payload_json, '$.image') AS image, created_at AS at FROM campaign_events
       WHERE campaign_id = ? AND type = 'location_map_ready' AND json_extract(payload_json, '$.locationId') = ? ORDER BY seq`,
    )
    .all(campaignId, locationId) as Array<{ image: string | null; at: string }>;
  const versions = new Map<string, MapVersion>();
  const add = (image: GeneratedImage | null, at: string | null) => {
    if (image && (isGeneratedImagePath(image.url) || isUploadedImagePath(image.url))) {
      const known = versions.get(image.url);
      // What was read off it later joins what it was published with.
      versions.set(image.url, { image: { ...known?.image, ...image }, at: known ? known.at : at });
    }
  };
  for (const row of rows) {
    add(parseJson<GeneratedImage | null>(row.image, null), row.at);
  }
  const logged = [...versions.keys()].reverse();
  const current = getLocation(locationId)?.mapImage ?? null;
  for (const image of [current, ...listKeptMaps(locationId)]) {
    add(image, null);
  }
  const unlogged = [...versions.keys()].filter((url) => !logged.includes(url));
  return [...logged, ...unlogged].map((url) => versions.get(url)!).filter(({ image }) => existsSync(pictureFile(image.url)));
}
