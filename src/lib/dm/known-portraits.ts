// The people a table knows, painted unasked. set_npc never paints the person
// it registers, and a fight paints only who takes the field
// (src/lib/dm/fight-portraits.ts), so the shopkeeper a party talked with for
// an hour kept a stand-in face. With the table's switch on (StorySettings
// npcPortraits) everyone the party has met, or has heard speak, gets one.
// Someone only talked about does not: the table has not seen them.
//
// Every seat sees the face, so it is painted from what every seat has read:
// the story's own passages about them, with the people and gender their
// stand-in already shows. Their role, trait and personality are the
// storyteller's notes and may hold a secret, so none of them is used.
import { getCampaignById, type Campaign } from "@/lib/db/campaigns";
import { getDatabase } from "@/lib/db/core";
import { listCastNpcs, type Npc } from "@/lib/db/npcs";
import { heardKey, namesHeard } from "@/lib/dm/cast-logic";
import { facesAsked } from "@/lib/dm/fight-portraits";
import { requestUtilityMessage } from "@/lib/dm/model";
import { imageProducerReady } from "@/lib/image-generate";
import { parseImageEnglish } from "@/lib/image-english-logic";
import { arcTextTimeoutMs } from "@/lib/model-client";
import { queueNpcPortrait } from "@/lib/portrait";
import { configuredDefaultStorySettings } from "@/lib/runtime-defaults";
import { stripReasoningArtifacts } from "@/lib/story-prompt";

// How many are sent to the painter at once. A finished face touches the cast,
// which looks again, so a table with many people waiting works through them
// without filling the queue its scenes and maps share.
const AT_ONCE = 2;

const PASSAGES = 6;
const PASSAGE_CHARS = 700;

// Who the lines on show were spoken by, by id.
function haveSpoken(campaignId: string): Set<string> {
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
  return faceless
    .filter((npc) => npc.metAt || spoken.has(npc.id))
    .sort((a, b) => Date.parse(a.metAt || a.heardAt) - Date.parse(b.metAt || b.heardAt));
}

// What the story has said of them to the whole table: the passages that name
// them, the first ones (where a person is described) before the latest.
export function passagesAbout(campaignId: string, npc: Pick<Npc, "id" | "name">): string[] {
  const rows = getDatabase()
    .prepare(`SELECT content FROM campaign_messages WHERE campaign_id = ? AND author_type = 'dm' ORDER BY seq`)
    .all(campaignId) as Array<{ content: string }>;
  const names = (text: string) => namesHeard([npc], [heardKey(text, [])]).length > 0;
  const named = rows.flatMap((row) => {
    // Their paragraph and the one before it: a stranger is often described
    // first and named in the next breath.
    const paragraphs = row.content.split(/\n\s*\n/);
    const at = paragraphs.findIndex(names);
    return at < 0 ? [] : [paragraphs.slice(Math.max(0, at - 1), at + 1).map((text) => text.slice(0, PASSAGE_CHARS)).join("\n")];
  });
  return named.length > PASSAGES ? [...named.slice(0, PASSAGES - 2), ...named.slice(-2)] : named;
}

export const LOOKS_SYSTEM =
  'You prepare text for an image generator that paints one person\'s portrait and reads only English. You get a JSON object with a person\'s name and passages of a tabletop RPG story. Reply with only a JSON object {"looks": "..."}: at most 60 words of plain English on what that person visibly looks like (build, skin, hair, age, clothing, expression, what they visibly do for a living). Use only what the passages say of this person. Leave out names, other people, events, secrets and guesses. If the passages say nothing about their looks, "looks" is "an ordinary person".';

// Their looks in English. A failed or unreadable reply throws, so the job
// fails rather than keeping a face that has nothing to do with them.
async function looksFromStory(campaign: Campaign, npc: Npc): Promise<string> {
  const passages = passagesAbout(campaign.id, npc);
  if (!passages.length) {
    return "";
  }
  const { message, error } = await requestUtilityMessage(
    campaign.settings,
    [
      { role: "system", content: LOOKS_SYSTEM },
      { role: "user", content: JSON.stringify({ name: npc.name, passages }) },
    ],
    { meta: { task: "npc_looks" }, timeoutMs: arcTextTimeoutMs(), thinking: false },
  );
  const reply = error ? null : parseImageEnglish(stripReasoningArtifacts(String(message?.content ?? "")), ["looks"]);
  if (!reply) {
    throw new Error("The looks for the portrait could not be read from the story.");
  }
  return reply.looks.slice(0, 600);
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
  for (const npc of waiting.filter((one) => !facesAsked().has(one.id)).slice(0, AT_ONCE)) {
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
}
