// A place's map follows what the table was told (src/lib/dm/map-read.ts):
// nothing is painted before the narration is out, a door that opened is an
// edit of the picture there is, a scene that went indoors with no location
// call gets its own map, and everything else leaves the picture alone. The
// scripted fake program reads; a stand-in for the OpenAI images API paints.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-map-read-"));
const scriptFile = path.join(dir, "script.json");
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.HARNESS_FAKE = "1";
process.env.HARNESS_FAKE_SCRIPT = scriptFile;
process.env.DM_THINKING = "0";
const home = process.cwd();
process.chdir(dir);
register("./lib/register-alias.mjs", new URL(`file://${path.join(home, "scripts", "x.mjs")}`));

const logic = await import("../src/lib/dm/map-read-logic.ts");
const { fakePng } = await import("../src/lib/harness/adapters/fake.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { allocateSeq, createCampaign, getCampaignById, setCampaignStatus, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { createSheet } = await import("../src/lib/db/sheets.ts");
const { createSheetSchema } = await import("../src/lib/schemas/sheet.ts");
const { insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { getCurrentLocation, getLocation, setLocationMap } = await import("../src/lib/db/locations.ts");
const { handleLocationCall } = await import("../src/lib/dm/turn-location.ts");
const { settleTurnMap } = await import("../src/lib/dm/map-read.ts");
const { startDmTurn } = await import("../src/lib/dm/turn.ts");
const { enqueueMediaJob } = await import("../src/lib/media-queue.ts");
const { imageVariantsSettled } = await import("../src/lib/image-variants.ts");
const { subscribe } = await import("../src/lib/events.ts");
const { handleMcpRequest } = await import("../src/lib/agents/mcp-server.ts");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const painted = [];
// Set by a test that looks on while a render is under way.
let brush = null;
let editDoor = true;
const order = [];
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (req.url === "/api/mcp") {
    const response = await handleMcpRequest(
      new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers, body: req.method === "GET" ? undefined : body }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }
  const kind = req.url === "/v1/images/edits" ? "edit" : "new";
  painted.push({ kind, body: body.toString("latin1") });
  order.push("painted");
  if (brush) {
    brush.started();
    await brush.release;
  }
  res.setHeader("content-type", "application/json");
  if (kind === "edit" && !editDoor) {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: { message: "busy" } }));
    return;
  }
  res.end(JSON.stringify({ data: [{ b64_json: fakePng(48, 32).toString("base64") }] }));
});
server.keepAliveTimeout = 0;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
process.env.HARNESS_MCP_URL = `${base}/api/mcp`;

try {
  await test("a reading says what to paint or is none", () => {
    assert.deepEqual(logic.parseMapReading('{"map":"keep","change":"","layout":""}'), { map: "keep" });
    assert.deepEqual(logic.parseMapReading('```json\n{"map":"change","change":"The north door stands open."}\n```'), { map: "change", change: "The north door stands open." });
    assert.deepEqual(logic.parseMapReading('{"map":"draw","layout":"A hall.","people":null}'), { map: "draw", layout: "A hall.", people: "" });
    assert.equal(logic.parseMapReading('{"map":"change","change":""}'), null);
    assert.equal(logic.parseMapReading('{"map":"draw"}'), null);
    assert.equal(logic.parseMapReading("The door opens."), null);
  });

  await test("a change waiting in the queue is carried by the next, and a new picture leaves both behind", () => {
    const one = logic.plannedWith(undefined, { map: "change", change: "Door open." });
    const two = logic.plannedWith(one, { map: "change", change: "Table overturned." });
    assert.deepEqual(two.changes, ["Door open.", "Table overturned."]);
    assert.deepEqual(logic.plannedWith(two, { map: "draw", layout: "A cellar.", people: "" }), { layout: "A cellar.", people: "", changes: [] });
    assert.match(logic.shownAfter("A hall.", two), /^A hall\. .*Door open\..*Table overturned\./);
  });

  saveGlobalConfig({
    harness: { id: "claude", model: "fake-model" },
    text: { provider: "harness" },
    images: { defaultBackend: "openai", openaiBaseUrl: `${base}/v1`, openaiApiKey: "sk-not-real", openaiModel: "painter" },
  });
  const lead = createUser("rowan", "x");
  const { id } = createCampaign(lead.id, {
    title: "The Ford", description: "", theme: "", maxPlayers: 4, startingLevel: 3, difficulty: "normal",
    gameSettings: { tableLanguage: "english", ttsEnabled: false, stages: { compaction: false } },
  });
  updateStorySettings(id, { textProvider: "harness", imageBackend: "openai" });
  setCampaignStatus(id, "active");
  const campaign = () => getCampaignById(id);
  const says = (answer) => fs.writeFileSync(scriptFile, JSON.stringify([[{ text: typeof answer === "string" ? answer : JSON.stringify(answer) }]]));
  const asks = () => (globalThis.__odmFakeHarnessLog ?? []).filter((entry) => entry.kind === "prompt").map((entry) => String(entry.detail));
  // A turn as finalize hands it over: the location call it made, if any.
  const told = async (narration, call) => {
    const conversation = [];
    if (call) {
      const args = JSON.stringify({ visionClear: true, ...call.args });
      const result = handleLocationCall(campaign(), call.name, args, true, false, true);
      assert.equal(result.ok, true, JSON.stringify(result));
      conversation.push(
        { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: call.name, arguments: args } }] },
        { role: "tool", tool_call_id: "c1", content: JSON.stringify(result) },
      );
    }
    painted.length = 0;
    globalThis.__odmFakeHarnessLog = [];
    await settleTurnMap(campaign(), { id: "t", conversation }, narration);
    await enqueueMediaJob(`drain ${Math.random()}`, async () => {});
  };

  await test("an arrival is painted from the narration, not from the layout sent before it", async () => {
    says({ map: "draw", layout: "A cobbled lane before a warehouse with one closed red door." });
    await told("You stop before the warehouse. Its red door is shut.", { name: "move_party", args: { name: "The Warehouse", layoutDescription: "a wide harbor square" } });
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.match(painted[0].body, /closed red door/);
    assert.doesNotMatch(painted[0].body, /harbor square/);
    assert.match(asks()[0], /There is no map yet[^]*Its red door is shut/);
  });

  await test("talk and searching leave the picture alone, whatever the layout says now", async () => {
    const before = getCurrentLocation(id).mapImage.url;
    says({ map: "keep" });
    await told("You look around. A cat watches.", { name: "update_location", args: { layoutDescription: "a lane, a red door, a cat" } });
    assert.equal(painted.length, 0);
    assert.equal(getCurrentLocation(id).mapImage.url, before);
  });

  await test("a door that opened is an edit of the same picture", async () => {
    const before = getCurrentLocation(id).mapImage;
    says({ map: "change", change: "The red door stands open." });
    await told("The red door swings open.");
    assert.deepEqual(painted.map((entry) => entry.kind), ["edit"]);
    assert.match(painted[0].body, /Keep this exact top-down map[^]*The red door stands open/);
    const after = getCurrentLocation(id).mapImage;
    assert.notEqual(after.url, before.url);
    assert.ok(after.prompt.startsWith(before.prompt) && after.prompt.includes("The red door stands open."), "the next read knows the door is open");
  });

  await test("an edit that fails keeps the picture and paints no new one", async () => {
    const before = getCurrentLocation(id).mapImage.url;
    editDoor = false;
    says({ map: "change", change: "A crate is smashed." });
    await told("The crate splinters.");
    editDoor = true;
    assert.ok(painted.every((entry) => entry.kind === "edit"));
    assert.equal(getCurrentLocation(id).mapImage.url, before);
  });

  await test("a scene that went indoors with no location call gets the room's map", async () => {
    says({ map: "draw", layout: "A long hall stacked with crates." });
    await told("You step through and stand among the crates.");
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.match(painted[0].body, /long hall stacked with crates/);
  });

  await test("the same room under a new name keeps its picture", async () => {
    const before = getCurrentLocation(id);
    says({ map: "keep" });
    await told("You are among the crates.", { name: "move_party", args: { name: "Crate Hall", layoutDescription: "a hall of crates" } });
    const now = getCurrentLocation(id);
    assert.notEqual(now.id, before.id);
    assert.equal(painted.length, 0);
    assert.equal(now.mapImage.url, before.mapImage.url);
    assert.match(asks()[0], /The map now shows:[^]*long hall stacked with crates/);
  });

  await test("an unreadable answer paints an arrival from the record and touches no map there is", async () => {
    says("no idea");
    await told("You climb the stairs.", { name: "move_party", args: { name: "The Loft", layoutDescription: "a low loft under the beams" } });
    assert.match(painted[0].body, /low loft under the beams/);
    const loft = getCurrentLocation(id);
    await told("Dust everywhere.");
    assert.equal(painted.length, 0);
    assert.equal(getLocation(loft.id).mapImage.url, loft.mapImage.url);
  });

  // A picture under way was seen by nobody: the plan had left the list and
  // the painting was not stored, so the next passage had the room painted a
  // second time and it looked different.
  await test("a passage told while the room is being painted is read against that painting", async () => {
    let started;
    let release;
    const begun = new Promise((resolve) => (started = resolve));
    brush = { started, release: new Promise((resolve) => (release = resolve)) };
    const turn = (narration, answer) => {
      says(answer);
      return settleTurnMap(campaign(), { id: "t", conversation: [] }, narration);
    };
    painted.length = 0;
    await turn("You are down in the vault now.", { map: "draw", layout: "A vault with nine stone pillars." });
    await begun;
    globalThis.__odmFakeHarnessLog = [];
    const second = turn("You talk among the pillars.", { map: "keep" });
    // The same room, given a name only now.
    const args = JSON.stringify({ visionClear: true, name: "Pillar Vault", layoutDescription: "a vault" });
    const moved = handleLocationCall(campaign(), "move_party", args, true, false, true);
    const third = settleTurnMap(
      campaign(),
      { id: "t", conversation: [
        { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "move_party", arguments: args } }] },
        { role: "tool", tool_call_id: "c1", content: JSON.stringify(moved) },
      ] },
      "This is the Pillar Vault.",
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(asks().length, 0, "nobody is asked before the picture is there");
    brush = null;
    release();
    await second;
    await third;
    await enqueueMediaJob(`drain ${Math.random()}`, async () => {});
    assert.equal(asks().length, 2);
    for (const ask of asks()) assert.match(ask, /The map now shows:[^]*nine stone pillars/);
    assert.equal(painted.length, 1, "one room, one picture");
    assert.match(getCurrentLocation(id).mapImage.prompt, /nine stone pillars/);
  });

  await test("a map somebody uploaded is never painted over", async () => {
    const loft = getCurrentLocation(id);
    setLocationMap(loft.id, { ...loft.mapImage, url: "/uploads/own.webp" });
    says({ map: "draw", layout: "A cellar." });
    await told("You are in the cellar.");
    assert.equal(painted.length + asks().length, 0);
  });

  await test("a whole turn paints its place only once the passage is out", async () => {
    const mira = createSheet(id, lead.id, 3, createSheetSchema.parse({
      name: "Mira", race: "human", class: "rogue",
      abilities: { str: 14, dex: 17, con: 13, int: 12, wis: 12, cha: 11 },
      maxHp: 24, ac: 15, hitDice: { die: "d8", total: 3, spent: 0 },
      proficiencies: { saves: ["dex", "int"], skills: [], languages: ["common"], tools: [], armor: [], weapons: [] },
      equipment: [], gold: 5,
    }));
    insertCampaignMessage({ campaignId: id, seq: allocateSeq(id), authorType: "player", userId: lead.id, characterId: mira.id, content: "We walk on to the old mill and go in." });
    fs.writeFileSync(scriptFile, JSON.stringify([[
      { call: "move_party", args: { name: "The Old Mill", layoutDescription: "a round mill room", visionClear: true } },
      { wait: 400 },
      { text: "You stand in the round room of the old mill. Flour dust hangs in the air." },
    ]]));
    order.length = 0;
    painted.length = 0;
    const stop = subscribe(id, (chunk) => {
      const type = /^event: (.*)$/m.exec(chunk)?.[1];
      if (type === "message_added") order.push("told");
      if (type === "location_map_ready") order.push("shown");
    });
    await startDmTurn(id);
    for (let waited = 0; waited < 15_000 && !order.includes("shown"); waited += 50) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    stop();
    assert.equal(getCurrentLocation(id).name, "The Old Mill");
    assert.deepEqual(order.slice(0, 1), ["told"], order.join());
    assert.equal(order.filter((entry) => entry === "painted").length, 1, order.join());
  });

  console.log(`test-map-read: ${passed} passed`);
} finally {
  await imageVariantsSettled();
  server.close();
  process.chdir(home);
  removeTempDir(dir);
}
