// The people on a place's map. The map is painted from the place's name and
// layout, and the layout holds rooms and exits, so a tavern the narrator had
// just filled with guests was drawn empty. With the table's switch on
// (StorySettings mapPeople) both location tools gain one field for who is in
// sight. It is kept with the place for a redraw and goes to the painter
// alone (src/lib/dm/maps.ts).
//
// The field is offered only while it can be used, so a table without the
// switch sends the tools it always sent.
import type { Campaign } from "@/lib/db/campaigns";

export function mapPeopleOn(campaign: Pick<Campaign, "settings" | "gameSettings">): boolean {
  return campaign.settings.mapPeople && campaign.settings.imageGenerationEnabled && campaign.gameSettings.mapsEnabled;
}

// Every player sees the map, so whoever the party has not noticed stays off.
export const visiblePeopleProperty = {
  type: "string",
  description:
    "For the map: who is openly in sight, how many and where, matching your narration (six guests at three tables, the innkeeper behind the bar). Empty if nobody. Leave out the party and never give away anyone hidden, disguised or unnoticed.",
} as const;

type LocationTool = { function: { parameters: { properties: object } } };

export function withVisiblePeople<T extends LocationTool>(tool: T): T {
  const { parameters } = tool.function;
  return {
    ...tool,
    function: {
      ...tool.function,
      parameters: { ...parameters, properties: { ...parameters.properties, visiblePeople: visiblePeopleProperty } },
    },
  };
}
