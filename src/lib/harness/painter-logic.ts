// Which agent program paints. The storyteller and the painter are two jobs:
// a table may be narrated by a program with no image tool (Claude Code) and
// painted by another (Codex). Pure, so the admin page, the server and the
// tests read the choice the same way.

import type { HarnessConfig, HarnessId } from "./types.ts";

type PainterChoice = Pick<HarnessConfig, "id" | "picturesId">;

// Blank follows the storyteller, as it was before the two could differ.
export function painterId(config: PainterChoice): HarnessId | "" {
  return config.picturesId || config.id;
}

// The story's model belongs to the storyteller: another program does not
// know its name, so it paints on its own default.
export function painterModel(config: PainterChoice & Pick<HarnessConfig, "model">): string {
  return painterId(config) === config.id ? config.model : "";
}

// Whether a save changes what paints, so the test picture that cleared the
// old painter no longer counts. The path belongs to the storyteller, so it
// matters only while that program is also the painter.
export function painterMoved(
  before: PainterChoice & Pick<HarnessConfig, "binaryPath">,
  patch: Partial<PainterChoice & Pick<HarnessConfig, "binaryPath">>,
): boolean {
  const after = {
    id: patch.id ?? before.id,
    picturesId: patch.picturesId ?? before.picturesId,
    binaryPath: patch.binaryPath ?? before.binaryPath,
  };
  const pathOf = (config: typeof after) => (painterId(config) === config.id ? config.binaryPath : "");
  return painterId(after) !== painterId(before) || pathOf(after) !== pathOf(before);
}
