// The story's own pictures: when a table gets one, what the painter is told
// and shown, and what the TV has up. The narrator is a scripted model and the
// painter a stand-in for the OpenAI images API.
// Run: npx vitest run scripts/test-scene-pictures.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { call as modelCall, fakeModel, reply, settleQueue } from "./lib/enforce-narrator.mjs";
import { suite } from "./lib/enforce-harness.mjs";
import { openWorld } from "./lib/enforce-world.mjs";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const { test, finish } = suite("test-scene-pictures");
const logic = await import("../src/lib/dm/scene-picture-logic.ts");
const { tvScene, WAIT_PASSAGES } = await import("../src/app/campaigns/[campaignId]/tv-scene-logic.ts");
const { buildModelWorkflow, takesReferences } = await import("../src/lib/image-models/workflow.ts");
const { comfyModel } = await import("../src/lib/image-models/catalog.ts");
const { encodePng } = await import("../src/lib/image-variants.ts");
const { imageSize } = await import("../src/lib/image-format.ts");

const at = (minute) => `2027-01-02T10:${String(minute).padStart(2, "0")}:00Z`;
const passages = (...marks) => marks.map((mark, index) => ({ id: `m${index}`, place: mark[0], createdAt: at(index), pictured: mark.includes("*"), failed: mark.includes("!") }));
const due = (pace, marks, more = {}) => logic.pictureDue({ pace, passages: passages(...marks), split: false, fightEnded: null, ...more });

await test("a new place and the end of a fight get a picture at every pace; the rest hangs on the pace", () => {
  for (const pace of ["rare", "normal", "often"]) {
    assert.equal(due(pace, ["a"]), "yes", "the first scene");
    assert.equal(due(pace, ["a*", "b"]), "yes", "a new place");
    assert.equal(due(pace, ["a*", "b*", "a"]), "yes", "coming back is a new scene");
    assert.equal(due(pace, ["a*", "a"]), "no", "the same place, a line later");
    assert.equal(due(pace, ["a*", "a"], { fightEnded: at(1) }), "yes", "after the fight");
    assert.equal(due(pace, ["a*"]), "no", "it has one");
  }
  assert.equal(due("often", ["a*", "a", "a"]), "ask");
  assert.equal(due("normal", ["a*", "a", "a"]), "no");
  assert.equal(due("normal", ["a*", "a", "a", "a"]), "ask");
  assert.equal(due("rare", ["a*", "a", "a", "a", "a"]), "no");
});

await test("a split party's cuts are no arrivals, and a painter that failed is given a rest", () => {
  assert.equal(due("rare", ["a*", "b*", "a"], { split: true }), "no");
  assert.equal(due("rare", ["a!", "a"]), "no");
  assert.equal(due("rare", ["a!", "a", "a", "a", "a"]), "yes");
});

await test("what changed is weighed by the pace, and the narrator's own request counts", () => {
  assert.equal(logic.changeEnough("normal", "some", false), false);
  assert.equal(logic.changeEnough("normal", "big", false), true);
  assert.equal(logic.changeEnough("normal", "none", true), true);
  assert.equal(logic.changeEnough("often", "some", false), true);
  assert.equal(logic.changeEnough("rare", "big", true), false);
});

await test("the painter reads people by their looks, never by name", () => {
  const words = logic.toldApart(["female elf ranger", "male human bard", "female elf ranger"]);
  assert.deepEqual(words, ["the first female elf ranger", "the male human bard", "the second female elf ranger"]);
  const figures = words.map((who, index) => ({ who, portrait: `/uploads/${index}.png`, mark: `P${index + 1}`, name: `N${index}`, looks: "" }));
  const staged = logic.stagedPicture("[P2] bows to [P1]. [P2] smiles at [P9].", figures);
  assert.equal(staged.prompt, "the male human bard bows to the first female elf ranger. the male human bard smiles at somebody.");
  assert.deepEqual(staged.people.map((person) => person.who), ["the male human bard", "the first female elf ranger"]);
  assert.equal(logic.parseSceneReading("no"), null);
  assert.equal(logic.parseSceneReading('{"change":"huge","picture":"A hall."}').change, "none");
});

await test("the TV shows the newest picture told of the place, and holds the last one while the next is painted", () => {
  const told = (place, url = null, coming = false) => ({ place, url, coming });
  const tv = (list, place, more = {}) => tvScene({ told: list, place, split: false, staged: true, ...more });
  assert.equal(tv([told("a", "1"), told("a"), told("a", "2"), told("a")], "a"), "2");
  assert.equal(tv([told("a", "1")], "b"), "1", "arrived, nothing told there yet");
  assert.equal(tv([told("a", "1"), told("b", null, true)], "b"), "1", "its own is on the way");
  const long = [told("a", "1"), ...Array(WAIT_PASSAGES + 1).fill(told("b"))];
  assert.equal(tv(long, "b"), null, "none came: the map");
  assert.equal(tv([told("a", "1"), told("b")], "b", { staged: false }), null, "no picture comes by itself here: the map");
  assert.equal(tv([told("a", "1"), told("b", "2"), told("a")], "a"), "2", "the old picture of a place is not brought back");
  assert.equal(tv([told("a", "1"), told("b", "2"), told("a")], "a", { split: true }), "1", "but a cut to the others is");
  assert.equal(tv([told("a", "1")], "b", { split: true }), null, "and never the wrong half of the party");
});

await test("a ComfyUI model that takes pictures is handed the portraits, any other is not", () => {
  const graph = (id, references, more = {}) => {
    const model = comfyModel(id);
    const files = Object.fromEntries(Object.keys(model.files ?? {}).map((slot) => [slot, `${slot}.safetensors`]));
    return Object.values(buildModelWorkflow(model, { prompt: "x", width: 1024, height: 768, seed: 1, files, references, ...more }));
  };
  const encode = graph("qwen_image_21_turbo", ["one.png", "two.png"]).find((node) => node.class_type === "TextEncodeQwenImage21");
  assert.ok(encode.inputs["images.image_1"] && encode.inputs["images.image_2"] && !encode.inputs["images.image_3"]);
  assert.equal(Object.keys(graph("qwen_image_21_turbo").find((node) => node.class_type === "TextEncodeQwenImage21").inputs).some((key) => key.startsWith("images.")), false);
  const sheet = graph("qwen_image_21_turbo", ["plan.png"], { over: true }).find((node) => node.class_type === "TextEncodeQwenImage21");
  assert.deepEqual([encode.inputs.resolution, sheet.inputs.resolution], [1024, 0], "a plan is painted over at its own size");
  const plain = ["z_image_turbo", "flux2_klein_4b"].map(comfyModel).find(Boolean);
  if (plain) assert.equal(takesReferences(plain), 0);
});

// ---- at a table ----
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-scene-pictures-"));
const home = process.cwd();
const picture = async (side, shade) => Buffer.from(await encodePng({ data: new Uint8ClampedArray(side * side * 4).fill(shade), width: side, height: side }));
const small = await picture(16, 90);
const calls = [];
let editDoor = true;
const api = http.createServer((request, response) => {
  const parts = [];
  request.on("data", (part) => parts.push(part));
  request.on("end", () => {
    calls.push({ path: request.url, body: Buffer.concat(parts).toString("latin1") });
    response.setHeader("Content-Type", "application/json");
    if (request.url.endsWith("/edits") && !editDoor) {
      response.statusCode = 404;
      return response.end(JSON.stringify({ error: { message: "Not found" } }));
    }
    response.end(JSON.stringify({ data: [{ b64_json: small.toString("base64") }] }));
  });
});
await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));

const model = await fakeModel();
const world = await openWorld({ gameSettings: { ttsEnabled: false, mapsEnabled: false } });
model.pointAt(world);
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { allocateSeq, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { getLatestDmMessage, insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { upsertCurrentLocation } = await import("../src/lib/db/locations.ts");
const { startDmTurn } = await import("../src/lib/dm/turn.ts");
const { paintMoment } = await import("../src/lib/dm/scene-picture.ts");
const { enqueueMediaJob } = await import("../src/lib/media-queue.ts");

process.chdir(dir);
const portrait = `/uploads/${randomUUID()}.png`;
fs.mkdirSync(path.join(dir, "public", "uploads"), { recursive: true });
fs.writeFileSync(path.join(dir, "public", portrait), await picture(1400, 120));
saveGlobalConfig({ images: { defaultBackend: "openai", openaiBaseUrl: `http://127.0.0.1:${api.address().port}/v1`, openaiApiKey: "sk-not-real", openaiModel: "painter" } });
const hero = world.addHero({ name: "Rowan Ashgrove", race: "elf", class: "ranger", portrait: { id: "p", url: portrait, name: "p.png", type: "image/png" }, appearance: "Very long silver hair, a scar through one brow." });
const set = (story) => updateStorySettings(world.campaignId, story);
set({ imageBackend: "openai", imageGenerationEnabled: true, autoImages: true, scenePace: "normal" });

const settled = async (before) => {
  await settleQueue(world.campaignId);
  for (let wait = 0; wait < 40 && model.sceneRequests.length === before; wait += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await new Promise((resolve) => setTimeout(resolve, 40));
  await enqueueMediaJob(`drain ${Math.random()}`, async () => {});
};
async function play(text, tools = []) {
  calls.length = 0;
  const before = model.sceneRequests.length;
  insertCampaignMessage({ campaignId: world.campaignId, seq: allocateSeq(world.campaignId), authorType: "player", userId: world.owner?.id ?? null, characterId: hero.id, content: "I look around." });
  model.script([reply({ text, calls: tools }), reply({ text })]);
  await startDmTurn(world.campaignId);
  await settled(before);
  return getLatestDmMessage(world.campaignId);
}

try {
  await test("arriving somewhere gets a picture painted after the hero's portrait, from what was told and no more", async () => {
    upsertCurrentLocation({ campaignId: world.campaignId, name: "The Ferry", layoutDescription: "A SECRET hatch under the rail.", followers: false });
    model.scenes([{ change: "none", picture: "[P1], with silver hair, leans on the rail of a tarred ferry and looks at the far shore." }]);
    const passage = await play("The ferry slides out into the mist.", [modelCall("generate_image", { prompt: "the smuggler hides below the hatch" })]);
    assert.ok(passage.generatedImage?.url, "the passage has its picture");
    assert.equal(passage.imageRequest.aspect, "landscape");
    assert.deepEqual(calls.map((each) => each.path), ["/v1/images/edits"], "the portrait went along");
    assert.match(calls[0].body, /name="image\[\]"/);
    assert.match(calls[0].body, /leans on the rail of a tarred ferry[^]*Reference picture 1 is the face of the/);
    assert.doesNotMatch(calls[0].body, /Rowan|smuggler/, "no name to letter, and not the narrator's own words");
    const read = JSON.stringify(model.sceneRequests[0].messages);
    assert.match(read, /slides out into the mist/);
    assert.match(read, /silver hair/, "the reader knows how the hero looks");
    assert.doesNotMatch(read, /SECRET|smuggler/, "the GM's notes never reach it");
  });

  await test("a large portrait is made smaller for the painter", async () => {
    const { facesOf } = await import("../src/lib/dm/scene-faces.ts");
    const faces = await facesOf({ needed: true, staged: { people: [{ who: "the elf", portrait }, { who: "a stranger", portrait: "/etc/passwd" }] } }, 4);
    assert.deepEqual(faces.shown, ["the elf"]);
    assert.equal(imageSize(faces.references[0]).width, 1024);
  });

  await test("the next lines there get none, until a turn of the story that is big enough", async () => {
    model.scenes([]);
    assert.equal((await play("Water slaps the hull.", [modelCall("generate_image", { prompt: "water" })])).imageRequest, undefined);
    assert.equal(model.sceneRequests.length, 0, "and the passage is not even read");
    await play("The ferryman hums.");
    model.scenes([{ change: "big", picture: "A huge eel rears over the bow." }]);
    assert.ok((await play("An eel rears over the bow.")).generatedImage?.url);
  });

  await test("switched off, nothing is read or painted, and anybody may still ask for this moment", async () => {
    set({ autoImages: false });
    upsertCurrentLocation({ campaignId: world.campaignId, name: "The Far Shore", followers: false });
    model.scenes([{ change: "none", picture: "Reeds bend on a grey shore." }]);
    const passage = await play("You step ashore among the reeds.");
    assert.equal(model.sceneRequests.length, 0);
    assert.equal(passage.imageRequest, undefined);
    const asked = await Promise.all([paintMoment(world.campaign(), passage.id), paintMoment(world.campaign(), passage.id)]);
    assert.deepEqual(asked.map((answer) => "ok" in answer), [true, false], "one at a time");
    await settled(-1);
    assert.ok(getLatestDmMessage(world.campaignId).generatedImage?.url);
    assert.ok("ok" in (await paintMoment(world.campaign(), passage.id)), "and again, once it is done");
    await settled(-1);
    assert.equal((await paintMoment(world.campaign(), "nope")).status, 404);
  });

  await test("an endpoint that takes no pictures paints from the words, and is not offered any again", async () => {
    set({ autoImages: true });
    editDoor = false;
    upsertCurrentLocation({ campaignId: world.campaignId, name: "The Old Mill", followers: false });
    model.scenes([{ change: "none", picture: "[P1] stands before a mill." }]);
    const passage = await play("A mill stands over the stream.");
    assert.ok(passage.generatedImage?.url);
    assert.deepEqual(calls.map((each) => each.path), ["/v1/images/edits", "/v1/images/generations"]);
    assert.doesNotMatch(calls[1].body, /Reference picture/);
  });
} finally {
  process.chdir(home);
  model.close();
  await new Promise((resolve) => api.close(resolve));
  removeTempDir(dir);
}
await finish();
