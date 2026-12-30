// The people a table knows, painted unasked. set_npc never paints the person
// it registers, and a fight paints only who takes the field
// (src/lib/dm/fight-portraits.ts), so the shopkeeper a party talked with for
// an hour kept a stand-in face. With the table's switch on (StorySettings
// npcPortraits) everyone the party has met, has heard speak or has fought
// gets one.
// Someone only talked about does not: the table has not seen them.
//
// Every seat sees the face, so it is painted from what every seat has read:
// the story's own passages about them, with the people and gender their
// stand-in already shows. Their role, trait and personality are the
// storyteller's notes and may hold a secret, so none of them is used.
import { codexPictureWords } from "@/lib/codex/codex";
import { getCampaignById, type Campaign } from "@/lib/db/campaigns";
import { getDatabase } from "@/lib/db/core";
import { listCastNpcs, type Npc } from "@/lib/db/npcs";
import { heardKey, namesHeard } from "@/lib/dm/cast-logic";
import { facesAsked } from "@/lib/dm/fight-portraits";
import { requestUtilityMessage } from "@/lib/dm/model";
import { normalizeSpokenLines } from "@/lib/dm/speech";
import { imageProducerReady } from "@/lib/image-generate";
import { parseImageEnglish } from "@/lib/image-english-logic";
import { textKey } from "@/lib/language/text-logic";
import { arcTextTimeoutMs } from "@/lib/model-client";
import { queueNpcPortrait, type PaintedLooks } from "@/lib/portrait";
import { configuredDefaultStorySettings } from "@/lib/runtime-defaults";
import { stripReasoningArtifacts } from "@/lib/story-prompt";

// How many are sent to the painter at once. A finished face touches the cast,
// which looks again, so a table with many people waiting works through them
// without filling the queue its scenes and maps share.
const AT_ONCE = 2;

// The first passages describe a person; the latest hold what came out since,
// a neighbour who turns out to be a machine.
const FIRST_PASSAGES = 4;
const LATEST_PASSAGES = 8;
const PASSAGE_CHARS = 700;
// How far back the words before a first naming are read.
const BEFORE = 2;
const BEFORE_PARAGRAPHS = 6;

// Who the lines on show were spoken by, by id.
export function haveSpoken(campaignId: string): Set<string> {
  const rows = getDatabase()
    .prepare(
      `SELECT DISTINCT json_extract(spoken.value, '$.speaker.id') AS id
       FROM campaign_messages AS message, json_each(message.speech_json) AS spoken
       WHERE message.campaign_id = ? AND message.author_type != 'player' AND spoken.type = 'object'
         AND json_extract(spoken.value, '$.speaker.kind') = 'npc'
         AND instr(message.content, json_extract(spoken.value, '$.line')) > 0`,
    )
    .all(campaignId) as Array<{ id: string }>;
  return new Set(rows.map((row) => row.id));
}

// Who took the field against or beside the party, and when first, by id.
export function haveFought(campaignId: string): Map<string, string> {
  const rows = getDatabase()
    .prepare(`SELECT npc_id AS id, MIN(created_at) AS at FROM encounter_enemies WHERE campaign_id = ? AND npc_id IS NOT NULL AND npc_id != '' GROUP BY npc_id`)
    .all(campaignId) as Array<{ id: string; at: string }>;
  return new Map(rows.map((row) => [row.id, row.at]));
}

// The people of this table who want a face, first met first.
export function knownToPaint(campaign: Pick<Campaign, "id" | "settings">): Npc[] {
  if (!campaign.settings.npcPortraits || !campaign.settings.imageGenerationEnabled) {
    return [];
  }
  const faceless = listCastNpcs(campaign.id).filter((npc) => !npc.archived && !npc.portraitUrl && (npc.metAt || npc.heardAt));
  if (!faceless.length) {
    return [];
  }
  const spoken = haveSpoken(campaign.id);
  const fought = haveFought(campaign.id);
  return faceless
    .filter((npc) => npc.metAt || spoken.has(npc.id) || fought.has(npc.id))
    .sort((a, b) => Date.parse(a.metAt || a.heardAt) - Date.parse(b.metAt || b.heardAt));
}

type Passages = {
  // What the table read just before they were first named: a stranger is
  // often described at length and gives a name an hour later.
  before: string[];
  // The passages that name them, or that they speak in.
  about: string[];
};

// What the story has said of them to the whole table: the passages about
// them, the first ones (where a person is described) before the latest.
// `sinceMet` is whether one of them was told once they were met: a person is
// marked met while the passage that shows them is still being written.
export function passagesAbout(campaignId: string, npc: Pick<Npc, "id" | "name" | "metAt">): Passages & { sinceMet: boolean } {
  const rows = (
    getDatabase()
      .prepare(`SELECT content, speech_json, created_at FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' ORDER BY seq`)
      .all(campaignId) as Array<{ content: string; speech_json: string | null; created_at: string }>
  ).map((row) => ({ ...row, paragraphs: row.content.split(/\n\s*\n/) }));
  const met = Date.parse(npc.metAt);
  // "Annas Laden": German owns a thing with a bare s.
  const names = [{ name: npc.name }, { name: `${npc.name}s` }];
  const about: string[] = [];
  let before: string[] | null = null;
  let sinceMet = false;
  rows.forEach((row, index) => {
    const theirs = linesOf(row.speech_json, npc.id);
    const spots = row.paragraphs.flatMap((text, spot) =>
      namesHeard(names, [heardKey(text, [])]).length > 0 || theirs.some((line) => text.includes(line)) ? [spot] : [],
    );
    if (!spots.length) {
      return;
    }
    const at = Math.min(...spots);
    sinceMet ||= !Number.isFinite(met) || theirs.length > 0 || Date.parse(row.created_at) >= met;
    if (!before) {
      before = [...rows.slice(Math.max(0, index - BEFORE), index).flatMap((earlier) => earlier.paragraphs), ...row.paragraphs.slice(0, at)]
        .slice(-BEFORE_PARAGRAPHS)
        .map((text) => text.slice(0, PASSAGE_CHARS));
    }
    // Their paragraphs with their neighbours: the look may come a breath
    // before the name or a breath after it.
    about.push(row.paragraphs.filter((_, spot) => spots.some((one) => Math.abs(one - spot) <= 1)).map((text) => text.slice(0, PASSAGE_CHARS)).join("\n"));
  });
  return {
    before: before ?? [],
    about: about.length > FIRST_PASSAGES + LATEST_PASSAGES ? [...about.slice(0, FIRST_PASSAGES), ...about.slice(-LATEST_PASSAGES)] : about,
    sinceMet,
  };
}

// The quoted lines this person speaks in one stored message.
function linesOf(speechJson: string | null, npcId: string): string[] {
  try {
    return normalizeSpokenLines(JSON.parse(speechJson ?? "null")).flatMap((spoken) =>
      spoken.speaker.kind === "npc" && spoken.speaker.id === npcId ? [spoken.line] : [],
    );
  } catch {
    return [];
  }
}

export const LOOKS_SYSTEM =
  'You prepare text for an image generator that paints one person\'s portrait and reads only English. You get a JSON object with a person\'s name, their gender where it is known, "about" (passages of a tabletop RPG story that name them or that they speak in) and "before" (what the table read just before they were first named, where they may appear without a name) and "known" (what the party has written down about them). Passages run from first to latest. Reply with only a JSON object {"being": "...", "looks": "..."}. "being" is what kind of being they are, in two to six words: "human", "wood elf", "clockwork construct of brass and wood", "ghost". Where a later passage or "known" reveals that they are not what they first seemed, "being" and "looks" show what they really are; an out-of-character note of the game master that corrects them wins over everything else. "being" is "human" when nothing says otherwise. "looks" is at most 80 words of plain English on what that person visibly looks like. Begin with their age ("a woman of about seventy"), then build, face, skin, hair, clothing, expression. For a construct, creature or spirit describe its own body instead (materials, joints, plates, glow, wear) and give it no human skin, hair or age the story does not mention. Keep every unflattering thing the story says, in words as strong as its own: wrinkles, scars, dirt, missing teeth, rags, a bent back. Never soften it and never add beauty, youth, armor or finery the story does not give them. Use "before" only for what is clearly this person. Leave out names, other people, events and secrets. Where the passages do not give the age or the clothing, choose what fits how they are spoken of and how they live (someone called old is old); where nothing is said of a human at all, describe a plain, everyday person of middle age in simple clothes.';

// What they are and how they look, in English, asked for a second time when the first reply cannot
// be read. A second failure throws, so the job fails rather than keeping a
// face that has nothing to do with them.
async function looksFromStory(campaign: Campaign, npc: Npc): Promise<PaintedLooks> {
  const { before, about } = passagesAbout(campaign.id, npc);
  // The party's own page on them, never a secret or a GM's note.
  const known = codexPictureWords(campaign, "person", npc.id);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { message, error } = await requestUtilityMessage(
      campaign.settings,
      [
        { role: "system", content: LOOKS_SYSTEM },
        { role: "user", content: JSON.stringify({ name: npc.name, gender: npc.gender, before, about, known }) },
      ],
      { meta: { task: "npc_looks" }, timeoutMs: arcTextTimeoutMs(), thinking: false },
    );
    const text = error ? "" : stripReasoningArtifacts(String(message?.content ?? ""));
    const reply = parseImageEnglish(text, ["looks"]);
    if (reply) {
      const being = parseImageEnglish(text, ["being"])?.being.slice(0, 80) ?? "";
      return { being: textKey(being) === "human" ? "" : being, looks: reply.looks.slice(0, 700) };
    }
  }
  throw new Error("The looks for the portrait could not be read from the story.");
}

function paintFromStory(campaign: Campaign, npc: Npc, queue: typeof queueNpcPortrait) {
  facesAsked().add(npc.id);
  queue(campaign, {
    id: npc.id,
    gender: npc.gender,
    race: npc.race,
    role: "",
    trait: "",
    personality: "",
    looks: () => looksFromStory(campaign, npc),
  });
}

declare global {
  var __odmFacesRepainted: Map<string, number> | undefined;
}

// A second press, or a second seat's, this soon asks for the same picture.
const REPAINT_AGAIN_MS = 60_000;

// A new face for one person the table knows, asked for at the table from the
// portrait itself. False when the story has not shown them yet, so
// there is nothing to paint from.
export function repaintKnown(campaign: Campaign, npc: Npc, queue: typeof queueNpcPortrait = queueNpcPortrait): boolean {
  if ((!npc.metAt && !npc.heardAt) || !passagesAbout(campaign.id, npc).about.length) {
    return false;
  }
  const asked = (globalThis.__odmFacesRepainted ??= new Map());
  if (Date.now() - (asked.get(npc.id) ?? 0) >= REPAINT_AGAIN_MS) {
    asked.set(npc.id, Date.now());
    paintFromStory(campaign, npc, queue);
  }
  return true;
}

// Fire-and-forget. Each person is asked for once until the server restarts or
// the switch is turned on `again`, so a render that fails is not repeated at
// every message. `queue` is the painter, passed in by the test.
export function paintKnownCast(
  campaignId: string,
  { again = false, queue = queueNpcPortrait }: { again?: boolean; queue?: typeof queueNpcPortrait } = {},
): void {
  const campaign = getCampaignById(campaignId);
  // The painter works with the server's picture settings (queueNpcPortrait).
  if (!campaign?.settings.npcPortraits || !imageProducerReady(configuredDefaultStorySettings())) {
    return;
  }
  const waiting = knownToPaint(campaign);
  if (again) {
    waiting.forEach((npc) => facesAsked().delete(npc.id));
  }
  // Nobody is painted before the story has shown them. A tool marks a person
  // met in the middle of a turn, and a face painted then had no words to go
  // by and came out as the style's young hero; the passage, once stored,
  // looks here again (src/lib/dm/cast.ts noteNamesHeard).
  const shown = (npc: Npc) => {
    // A foe nobody met before the fight was at most a rumour until then.
    const { about, sinceMet } = passagesAbout(campaignId, { ...npc, metAt: npc.metAt || (fought.get(npc.id) ?? "") });
    return about.length > 0 && (again || sinceMet);
  };
  const fought = haveFought(campaignId);
  let sent = 0;
  for (const npc of waiting) {
    if (sent >= AT_ONCE) {
      break;
    }
    if (!facesAsked().has(npc.id) && shown(npc)) {
      sent += 1;
      paintFromStory(campaign, npc, queue);
    }
  }
}
