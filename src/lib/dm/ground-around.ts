// The ground outside the place the party is in, for a fight whose place does
// not say: an inn whose yard the enemies stand in (issue 743), or a street
// nobody gave a kind. Both were drawn as open meadow, in the middle of a city.
//
// The bigger places it is part of answer first, then the places its routes
// lead to. An unclassified place takes only the bigger places' word: a route
// out of a cellar leads to the street above it, and says nothing of its floor.
import { holdsBuilding } from "@/lib/battlemap/building";
import { getCurrentLocation, listLocations } from "@/lib/db/locations";
import { findNamed } from "@/lib/language/text-logic";
import { placeTree } from "@/lib/overworld/places";

export function groundAround(campaignId: string, routes: boolean): string | null {
  const current = getCurrentLocation(campaignId);
  if (!current) {
    return null;
  }
  const places = listLocations(campaignId);
  const outside = (id: string) => {
    const bed = places.find((place) => place.id === id)?.ambience?.bed;
    return bed && holdsBuilding(bed) ? bed : null;
  };
  const tree = placeTree(places);
  const seen = new Set([current.id]);
  for (let parent = tree.parentOf.get(current.id); parent && !seen.has(parent); parent = tree.parentOf.get(parent)) {
    seen.add(parent);
    const bed = outside(parent);
    if (bed) {
      return bed;
    }
  }
  if (!routes) {
    return null;
  }
  for (const name of current.connections) {
    const place = findNamed(places, name, (entry) => [entry.name, ...entry.aliases]);
    const bed = place && outside(place.id);
    if (bed) {
      return bed;
    }
  }
  return null;
}
