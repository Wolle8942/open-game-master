"use client";

import { Loader2 } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { MapPicture } from "@/components/ui/MapPicture";
import { useT } from "@/lib/locale";
import { mapPlaceholder } from "@/lib/placeholders";
import type { SceneState } from "@/lib/scene/state";
import { TvFaces, type TvFace } from "@/app/campaigns/[campaignId]/TvFaces";
import { TvMood } from "@/app/campaigns/[campaignId]/TvMood";
import type { CampaignLocation, MediaStatus } from "@/app/campaigns/[campaignId]/useCampaignStream";

// The TV outside a fight (table/page.tsx): where the party stands, its name
// and its map as large as the screen allows. No list of places, no routes
// and no description: nobody in the room can scroll or tap them, and the map
// panel this replaces read a whole module's places out to the table.
//
// While the story is told a painted scene takes the map's place
// (tv-scene-logic.ts), which is what a table looks at when it is not asking
// where the door is.
//
// A map is squarer than a television, so the party stands on its left and
// the people it has met here on its right.
export function TvPlace({
  locations,
  placeId,
  mediaStatus = {},
  genre,
  scene = null,
  party = [],
  people = [],
  speaking = "",
  pictures = [],
}: {
  locations: CampaignLocation[];
  // The place the voice is at, which the scene may have left (useToldPlace.ts).
  placeId: string | null;
  mediaStatus?: Record<string, MediaStatus>;
  // The table's setting, for the stand-in plate of a place with no map.
  genre?: string | null;
  scene?: SceneState | null;
  party?: TvFace[];
  people?: TvFace[];
  // Whom the narration speaks for now, by id.
  speaking?: string;
  // The story's picture, in place of the map, after the one it takes over
  // from (useTvScene.ts). Empty: the map.
  pictures?: readonly string[];
}) {
  const t = useT();
  const place = locations.find((location) => location.id === placeId) ?? null;
  if (!place) {
    return <EmptyState art="map" title={t("No areas charted yet. Maps appear as the party explores.")} />;
  }
  const status = mediaStatus[place.id];
  const peopled = party.length > 0 || people.length > 0;
  const picture = place.mapImage?.url ?? mapPlaceholder({ scene: place.ambience?.bed, genre }, place.id);
  const drawing = !place.mapImage && status !== undefined && status.state !== "failed";
  return (
    <figure className="flex h-full w-full flex-col items-center gap-2" data-tv-place data-tv-told={pictures.length ? "" : undefined}>
      <figcaption className="gold-title relative z-[1] shrink-0 px-14 pt-1 text-center font-display text-2xl lg:text-4xl">{place.name}</figcaption>
      <div className={peopled ? "tv-place" : "flex min-h-0 w-full flex-1"}>
        {peopled ? <TvFaces label={t("The party")} people={party} speaking={speaking} /> : null}
        <div className="tv-place-map relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg">
          {pictures.length ? (
            pictures.map((url, index) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={url}
                src={url}
                alt={index === pictures.length - 1 ? t("Scene") : ""}
                className={index === pictures.length - 1 ? "tv-scene" : "tv-scene tv-scene-going"}
                data-tv-scene
              />
            ))
          ) : (
            <>
          {/* The whole picture, not a copy sized for a panel: a TV is the
              largest screen at the table. */}
          {place.mapImage ? (
            <MapPicture key={picture} src={picture} alt={t("Map of {name}", { name: place.name })} className="h-full w-full object-contain" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={place.id} src={picture} alt="" decoding="async" className="h-full w-full object-contain opacity-80" />
          )}
          <TvMood src={picture} framed={Boolean(place.mapImage)} scene={scene} kind={place.ambience?.bed ?? null} scenery={place.mapImage?.scenery ?? null} />
          {drawing ? (
            <p role="status" className="absolute inset-x-0 bottom-3 flex items-center justify-center gap-2 text-lg text-stone-200">
              <Loader2 className="size-5 animate-spin text-amber-400" aria-hidden="true" />
              {t("Drawing the map...")}
            </p>
          ) : null}
            </>
          )}
        </div>
        {peopled ? <TvFaces label={t("Also here")} people={people} speaking={speaking} /> : null}
      </div>
    </figure>
  );
}
