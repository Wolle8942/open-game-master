// The story's own pictures: after a narration the server decides whether the
// table gets a new one, has the passage read for what it shows, and paints it
// with the people looking like their portraits (the rules and the why are in
// scene-picture-logic.ts). It hangs under the passage like any picture, and
// the TV shows it in place of the map (tv-scene-logic.ts). Nothing waits for
// it: not the narration, its voice or the next turn.

import type { Campaign } from "@/lib/db/campaigns";
import { getCharacter } from "@/lib/db/characters";
import { getActiveEncounter, getLastFightEndTime } from "@/lib/db/encounters";
import { getLocation } from "@/lib/db/locations";
import { getCampaignMessage, listRecentMessages, setMessageImageRequest, type CampaignMessage } from "@/lib/db/messages";
import { getNpcById } from "@/lib/db/npcs";
import { getParty } from "@/lib/db/party";
import { listSheets } from "@/lib/db/sheets";
import { imagesAvailable } from "@/lib/capabilities";
import { fulfillMessageImage } from "@/lib/dm/images";
import { isNarration } from "@/lib/dm/ooc-question";
import { askReader } from "@/lib/dm/reader-call";
import {
  changeEnough,
  parseSceneReading,
  pictureDue,
  sceneReadMessages,
  stagedPicture,
  toldApart,
  type Passage,
  type SceneFigure,
} from "@/lib/dm/scene-picture-logic";
import { scenePeopleView } from "@/lib/dm/scene-people";
import { publishPersisted } from "@/lib/events";
import { imageProducerReady } from "@/lib/image-generate";
import { companionLook, libraryLook } from "@/lib/portrait";
import type { CharacterSheet } from "@/lib/schemas/sheet";
import type { ImageRequest } from "@/lib/types";

declare global {
  // Passages somebody asked a picture for, until it is there.
  var __odmAskedPictures: Map<string, string> | undefined;
}

// Whether this table's pictures are the server's to stage.
export function stagesScenes(campaign: Campaign): boolean {
  return campaign.settings.imageGenerationEnabled && campaign.settings.autoImages && imageProducerReady(campaign.settings);
}

const WORN_MAX = 6;

function sheetLooks(campaign: Campaign, sheet: CharacterSheet): { who: string; looks: string } {
  const own = sheet.libraryCharacterId ? getCharacter(sheet.libraryCharacterId) : null;
  const look = own && !sheet.isCompanion ? libraryLook(own, campaign.id) : companionLook(sheet, { personality: "" });
  const people = look.ancestry && look.race ? `${look.ancestry}-scaled ${look.race}` : look.race;
  const worn = sheet.equipment.filter((item) => item.equipped).map((item) => item.name).slice(0, WORN_MAX);
  return {
    who: [look.gender, people, look.className].filter(Boolean).join(" ").toLowerCase() || "adventurer",
    looks: [look.appearance, look.speciesLooks ?? "", worn.length ? `Wears and carries: ${worn.join(", ")}` : ""].map((part) => part.trim()).filter(Boolean).join(". "),
  };
}

const GROWN: Record<string, string> = { Female: "woman", Male: "man" };

// Everybody the story has shown at the passage's place: the heroes there and
// the people with a face. An NPC is given by that face and their gender
// alone: their record may say more than the table knows.
function figuresAt(campaign: Campaign, message: CampaignMessage): SceneFigure[] {
  const view = scenePeopleView(campaign, message.id);
  const sheets = new Map(listSheets(campaign.id).map((sheet) => [sheet.id, sheet]));
  const found = [
    ...view.party.flatMap((id) => {
      const sheet = sheets.get(id);
      return sheet ? [{ name: sheet.name, portrait: sheet.portrait?.url ?? "", ...sheetLooks(campaign, sheet) }] : [];
    }),
    ...view.people.map((person) => ({ name: person.name, portrait: person.portraitUrl, who: GROWN[getNpcById(person.id)?.gender ?? ""] ?? "stranger", looks: "" })),
  ];
  const words = toldApart(found.map(({ who }) => who));
  return found.map((figure, index) => ({ ...figure, who: words[index], mark: `P${index + 1}` }));
}

// The narrations up to this one, as the pace reads them.
function told(campaignId: string, message: CampaignMessage): CampaignMessage[] {
  return listRecentMessages(campaignId, 80).filter((each) => each.seq <= message.seq && isNarration(each));
}

const asPassage = (message: CampaignMessage): Passage => ({
  id: message.id,
  place: message.toldAtId ?? "",
  createdAt: message.createdAt,
  // A pop scare's picture is a moment, not the scene.
  pictured: !message.imageRequest?.scare && Boolean(message.generatedImage || message.imageRequest?.needed),
  failed: Boolean(message.imageRequest?.failed && !message.generatedImage),
});

async function readScene(campaign: Campaign, message: CampaignMessage, before: readonly CampaignMessage[]) {
  const figures = figuresAt(campaign, message);
  const reply = await askReader(
    campaign.settings,
    sceneReadMessages({
      place: message.toldAtId ? (getLocation(message.toldAtId)?.name ?? "") : "",
      before: before.slice(-2).map((each) => each.content),
      passage: message.content,
      figures,
    }),
    { task: "scene_picture" },
    (answer) => parseSceneReading(answer) !== null,
  );
  const reading = reply === null ? null : parseSceneReading(reply);
  return reading && { change: reading.change, ...stagedPicture(reading.picture, figures) };
}

function hang(campaign: Campaign, message: CampaignMessage, request: ImageRequest): Promise<void> {
  if (!setMessageImageRequest(message.id, request)) {
    return Promise.resolve();
  }
  const updated = getCampaignMessage(message.id);
  if (updated) {
    publishPersisted(campaign.id, "message_updated", { message: updated });
  }
  return fulfillMessageImage(campaign.id, message.id, request, campaign.settings);
}

// A scene is shown on a screen wider than tall, whatever shape the table
// picked for the pictures in its chat.
const requestFor = (campaign: Campaign, staged: { prompt: string; people: NonNullable<ImageRequest["staged"]>["people"] }, asked: boolean): ImageRequest => ({
  needed: true,
  prompt: staged.prompt,
  mode: campaign.settings.imageMode,
  backend: campaign.settings.imageBackend,
  aspect: "landscape",
  characterIds: [],
  staged: { people: staged.people, ...(asked ? { asked: true } : {}) },
});

// The narration is told; does the table get a picture of it? `own` is the
// one the narrator asked for, which says the moment matters. Its words are
// used only when the passage could not be read: the narrator writes them
// knowing what the players do not.
export async function stageScene(campaign: Campaign, messageId: string, own: ImageRequest | null): Promise<void> {
  try {
    const message = getCampaignMessage(messageId);
    if (!message || !isNarration(message) || getActiveEncounter(campaign.id) || !(await imagesAvailable(campaign.settings))) {
      return;
    }
    const passages = told(campaign.id, message);
    const pace = campaign.settings.scenePace;
    const due = pictureDue({
      pace,
      passages: passages.map(asPassage),
      split: getParty(campaign.id).away.length > 0,
      fightEnded: getLastFightEndTime(campaign.id),
    });
    if (due === "no") {
      return;
    }
    const scene = await readScene(campaign, message, passages.slice(0, -1));
    if (!scene) {
      if (own) {
        await hang(campaign, message, own);
      }
      return;
    }
    if (due === "yes" || changeEnough(pace, scene.change, own !== null)) {
      await hang(campaign, message, requestFor(campaign, scene, false));
    }
  } catch (error) {
    console.error("[scene-picture] the passage got no picture", error);
  }
}

// Somebody at the table asks for a picture of this moment. An error is a
// sentence for them; the picture itself comes as every other does.
export async function paintMoment(campaign: Campaign, messageId: string): Promise<{ ok: true } | { error: string; status: number }> {
  const asked = (globalThis.__odmAskedPictures ??= new Map());
  const message = getCampaignMessage(messageId);
  if (!message || message.campaignId !== campaign.id || !isNarration(message)) {
    return { error: "That passage is no longer there.", status: 404 };
  }
  if (!campaign.settings.imageGenerationEnabled) {
    return { error: "Image generation is off for this campaign.", status: 409 };
  }
  // One at a time for the whole table: everyone may press it.
  if (asked.has(campaign.id) || (message.imageRequest?.needed && !message.generatedImage)) {
    return { error: "A picture is already being painted. Wait for it to finish.", status: 409 };
  }
  asked.set(campaign.id, messageId);
  let painting: Promise<void> | null = null;
  try {
    if (!imageProducerReady(campaign.settings) || !(await imagesAvailable(campaign.settings))) {
      return { error: "Nothing is set up to paint pictures at this table.", status: 409 };
    }
    const passages = told(campaign.id, message);
    const scene = await readScene(campaign, message, passages.slice(0, -1));
    if (!scene) {
      return { error: "The passage could not be read for a picture. Try again in a moment.", status: 502 };
    }
    painting = hang(campaign, message, requestFor(campaign, scene, true));
    void painting.finally(() => asked.delete(campaign.id));
    return { ok: true };
  } finally {
    if (!painting) {
      asked.delete(campaign.id);
    }
  }
}
