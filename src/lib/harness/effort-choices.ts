// The efforts the admin card offers for an agent program. Its model pickers
// list what the program reports, and so does this: the story effort offers
// what the chosen story model lists (a blank story model being the program's
// own default), without being narrowed by the bookkeeping model (which has its
// own `utilityEffortChoices` picker). A model whose efforts the program does
// not say narrows nothing; the run checks what it actually gets. Pure, so
// scripts/test-harness-logic.mjs can pin it.

import { HARNESS_EFFORTS, type HarnessConfig, type HarnessStatus } from "./types.ts";

type Program = Pick<HarnessStatus, "models" | "defaultEfforts">;

export function effortChoices(program: Program, config: Pick<HarnessConfig, "model"> & Partial<Pick<HarnessConfig, "utilityModel">>): HarnessConfig["effort"][] {
  const listed = (id: string) => program.models.find((entry) => entry.id === id)?.efforts;
  const story = config.model ? listed(config.model) : program.defaultEfforts;
  return ["", ...HARNESS_EFFORTS.filter((effort) => !story || story.includes(effort))];
}

// The bookkeeping effort's choices: what the bookkeeping model lists (the
// story model when none is set), blank being the story's effort.
export function utilityEffortChoices(program: Program, config: Pick<HarnessConfig, "model" | "utilityModel">): HarnessConfig["utilityEffort"][] {
  const listed = (id: string) => program.models.find((entry) => entry.id === id)?.efforts;
  const efforts = config.utilityModel ? listed(config.utilityModel) : config.model ? listed(config.model) : program.defaultEfforts;
  return ["", ...HARNESS_EFFORTS.filter((effort) => !efforts || efforts.includes(effort))];
}

// The effort of a reader's short form, which the table waits on. A blank
// bookkeeping effort used to hand it the story's own: with the story on a
// high effort, every check of a finished passage thought as long as a scene
// deserves. "low" where the program lists it for the model, else as any
// bookkeeping run; an effort the admin chose for the bookkeeping stands.
export function readerEffort(program: Program | null, config: Pick<HarnessConfig, "model" | "utilityModel" | "effort" | "utilityEffort">): HarnessConfig["effort"] {
  if (config.utilityEffort || !program) return bookkeepingEffort(program, config);
  const { utilityModel, model } = config;
  const listed = utilityModel || model ? program.models.find((entry) => entry.id === (utilityModel || model))?.efforts : program.defaultEfforts;
  return listed?.includes("low") ? "low" : bookkeepingEffort(program, config);
}

// A model change keeps the effort only where the new models still offer it.
export function withOfferedEffort<T extends Pick<HarnessConfig, "model" | "utilityModel" | "effort"> & Partial<Pick<HarnessConfig, "utilityEffort">>>(program: Program, config: T): T {
  const story = effortChoices(program, config).includes(config.effort) ? config : { ...config, effort: "" };
  return !story.utilityEffort || utilityEffortChoices(program, story).includes(story.utilityEffort) ? story : { ...story, utilityEffort: "" };
}

// The effort a bookkeeping run asks for. A blank bookkeeping effort is the
// story's, but only where the bookkeeping model lists it: the story picker
// follows the story model alone (effortChoices), so a story effort the
// bookkeeping model lacks would be refused there (Codex answers an unknown
// reasoning effort with an error). It then runs at its own default. A model
// whose efforts the program does not say takes the story's, as before.
export function bookkeepingEffort(program: Program | null, config: Pick<HarnessConfig, "model" | "utilityModel" | "effort" | "utilityEffort">): HarnessConfig["effort"] {
  if (config.utilityEffort) return config.utilityEffort;
  if (!config.effort || !program) return config.effort;
  const listed = utilityEffortChoices(program, config);
  return listed.includes(config.effort) ? config.effort : "";
}
