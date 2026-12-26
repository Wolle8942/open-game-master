// How long each step between a player's move and the narrator's voice took,
// one line a step in the server's own log: a table that waits too long can
// then be measured without opening its database. Names, ids and times only,
// never a word of the story.
export function logTiming(step: string, facts: Record<string, string | number | undefined>): void {
  const told = Object.entries(facts)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([name, value]) => `${name}=${value}`)
    .join(" ");
  console.log(`[timing] ${new Date().toISOString()} ${step}${told ? ` ${told}` : ""}`);
}
