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
const { decodePicture, encodePng } = await import("../src/lib/image-variants.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { allocateSeq, createCampaign, getCampaignById, setCampaignStatus, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { createSheet } = await import("../src/lib/db/sheets.ts");
const { createSheetSchema } = await import("../src/lib/schemas/sheet.ts");
const { insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { getCurrentLocation, getLocation, listKeptMaps, listLocations, setLocationMap } = await import("../src/lib/db/locations.ts");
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
// What an edit comes back as: one spot changed on a sheet a shade warmer, or
// another picture altogether.
let editHow = "spot";
let sheets = 0;
let edits = 0;
const WIDTH = 480;
const HEIGHT = 320;
function newSheet() {
  sheets += 1;
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let at = 0; at < data.length; at += 4) {
    const x = (at / 4) % WIDTH;
    const y = Math.floor(at / 4 / WIDTH);
    const dark = (Math.floor(x / 40) + Math.floor(y / 32) * sheets) % 3 === 0;
    const tile = (Math.floor(x / 48) * 37 + Math.floor(y / 32) * 59) * (sheets + 2);
    data.set([dark ? 60 : 200, tile % 200, (sheets * 40 + tile) % 160, 255], at);
  }
  return { data, width: WIDTH, height: HEIGHT };
}
async function edited(body) {
  if (editHow === "redraw") return newSheet();
  edits += 1;
  const start = body.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const picture = await decodePicture(body.subarray(start, body.indexOf("IEND", start) + 8));
  const data = new Uint8ClampedArray(picture.data);
  for (let at = 0; at < data.length; at += 4) {
    const x = (at / 4) % WIDTH;
    const y = Math.floor(at / 4 / WIDTH);
    if (x >= 200 && x < 248 && y >= 96 && y < 144) data.set(edits % 2 ? [255, 0, 255, 255] : [0, 255, 0, 255], at);
    else data[at] += 4;
  }
  return { ...picture, data };
}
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
  res.end(JSON.stringify({ data: [{ b64_json: Buffer.from(await encodePng(kind === "edit" ? await edited(body) : newSheet())).toString("base64") }] }));
});
server.keepAliveTimeout = 0;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
process.env.HARNESS_MCP_URL = `${base}/api/mcp`;

try {
  await test("a reading says what to paint or is none", () => {
    assert.deepEqual(logic.parseMapReading('{"map":"keep","change":"","layout":""}'), { map: "keep" });
    assert.deepEqual(logic.parseMapReading('```json\n{"map":"change","change":"The north door stands open."}\n```'), { map: "change", change: "The north door stands open." });
    assert.deepEqual(logic.parseMapReading('{"map":"draw","layout":"A hall.","people":null}'), { map: "draw", layout: "A hall.", people: "", moved: "" });
    assert.deepEqual(logic.parseMapReading('{"map":"other","which":"2","moved":"back in the hall"}'), { map: "other", which: 2, moved: "back in the hall" });
    assert.equal(logic.parseMapReading('{"map":"other","which":0}'), null);
    assert.equal(logic.parseMapReading('{"map":"add","change":"A pantry.","layout":"A pantry."}'), null, "no room is drawn onto another map");
    assert.equal(logic.parseMapReading('{"map":"change","change":""}'), null);
    assert.equal(logic.parseMapReading('{"map":"draw"}'), null);
    assert.equal(logic.parseMapReading("The door opens."), null);
  });

  await test("a change waiting in the queue is carried by the next, and a new picture leaves both behind", () => {
    const one = logic.plannedWith(undefined, { map: "change", change: "Door open." });
    const two = logic.plannedWith(one, { map: "change", change: "Table overturned." });
    assert.deepEqual(two.changes, ["Door open.", "Table overturned."]);
    assert.deepEqual(logic.plannedWith(two, { map: "draw", layout: "A cellar.", people: "", moved: "" }), { layout: "A cellar.", people: "", changes: [] });
    assert.match(logic.shownAfter("A hall.", two), /^A hall\. .*Door open\..*Table overturned\./);
  });

  await test("the reader is told to leave animals off the map, whether it shows people or not", () => {
    for (const people of [true, false]) {
      const [system] = logic.mapReadMessages({ name: "A garden", layout: "", shown: "", others: [], narration: "A badger digs in the beds.", people });
      assert.match(system.content, /no living animal or monster/);
      assert.equal(/People alone, never an animal/.test(system.content), people);
    }
  });

  await test("a map is left only on words the passage really has", () => {
    assert.equal(logic.toldInPassage("Ihr tretet \u201ein die Halle\u201c\nund wartet.", "tretet in die Halle und"), true);
    assert.equal(logic.toldInPassage("Ihr wartet.", "tretet in die Halle"), false);
    assert.equal(logic.toldInPassage("Ihr wartet.", ""), false);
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
  // The board read off each new map (test-place-board.mjs) asks beside these.
  const asks = () => (globalThis.__odmFakeHarnessLog ?? []).filter((entry) => entry.kind === "prompt").map((entry) => String(entry.detail)).filter((ask) => !ask.includes("battle grid") && !ask.includes("water glitter") && !ask.includes("already drawn on the picture"));
  const looks = () => (globalThis.__odmFakeHarnessLog ?? []).filter((entry) => entry.kind === "prompt" && String(entry.detail).includes("already drawn on the picture")).length;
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

  // How many pixels differ away from the spot the stand-in changes.
  const outside = async (one, two) => {
    const read = (url) => decodePicture(fs.readFileSync(path.join(dir, "public", url)));
    const [a, b] = [await read(one), await read(two)];
    let count = 0;
    let within = 0;
    for (let at = 0; at < a.data.length; at += 4) {
      const x = (at / 4) % WIDTH;
      const y = Math.floor(at / 4 / WIDTH);
      const same = [0, 1, 2].every((c) => a.data[at + c] === b.data[at + c]);
      if (x > 140 && x < 310 && y > 40 && y < 210) within += same ? 0 : 1;
      else count += same ? 0 : 1;
    }
    return within || a.data.every((value, at) => value === b.data[at]) ? count : -1;
  };

  await test("an arrival is painted from the narration, not from the layout sent before it", async () => {
    says({ map: "draw", layout: "A cobbled lane before a warehouse with one closed red door." });
    await told("You stop before the warehouse. Its red door is shut.", { name: "move_party", args: { name: "The Warehouse", layoutDescription: "a wide harbor square" } });
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.match(painted[0].body, /closed red door/);
    assert.doesNotMatch(painted[0].body, /harbor square/);
    assert.match(asks()[0], /There is no map in front of the players yet[^]*Its red door is shut/);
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
    assert.deepEqual(await outside(before.url, after.url), 0, "every spot away from the door is the same to the pixel");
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

  await test("an answer that is another picture is not taken for the map with a change in it", async () => {
    const before = getCurrentLocation(id).mapImage.url;
    editHow = "redraw";
    says({ map: "change", change: "A crate is smashed." });
    await told("The crate splinters.");
    editHow = "spot";
    assert.deepEqual(painted.map((entry) => entry.kind), ["edit"]);
    assert.equal(getCurrentLocation(id).mapImage.url, before);
  });

  await test("a new map the passage tells no going for is not painted", async () => {
    const before = getCurrentLocation(id).mapImage.url;
    says({ map: "draw", layout: "Quite another lane.", moved: "You leave the lane" });
    await told("You wait in the rain.");
    assert.equal(painted.length, 0);
    assert.equal(getCurrentLocation(id).mapImage.url, before);
  });

  await test("a scene that went indoors with no location call gets the room's map", async () => {
    says({ map: "draw", layout: "A long hall stacked with crates.", moved: "You step through" });
    await told("You step through and stand among the crates.");
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.match(painted[0].body, /long hall stacked with crates/);
  });

  let lane;
  await test("back outside, the lane's own map hangs again, and back in, the hall's", async () => {
    const hall = getCurrentLocation(id).mapImage.url;
    lane = listKeptMaps(getCurrentLocation(id).id)[0];
    assert.match(lane.prompt, /cobbled lane/);
    says({ map: "other", which: 1, moved: "step back out" });
    await told("You step back out into the rain.");
    assert.match(asks()[0], /1\. The Warehouse: [^]*cobbled lane/);
    assert.equal(getCurrentLocation(id).mapImage.url, lane.url);
    says({ map: "other", which: 1, moved: "in again" });
    await told("You go in again.");
    assert.equal(getCurrentLocation(id).mapImage.url, hall);
    assert.equal(painted.length, 0);
    assert.equal(getCurrentLocation(id).kept, undefined, "no seat is sent the maps put by");
    assert.doesNotMatch(JSON.stringify(getCurrentLocation(id)), /cobbled lane/);
  });

  // Drawn onto the hall's sheet it stood on the wrong side, or had no way in.
  await test("the room next door gets its own map, its door where the hall has it, and the hall stays as it was", async () => {
    const hall = getCurrentLocation(id).mapImage;
    says({ map: "draw", layout: "A small office with a desk.", moved: "into the office", drawn: false, outdoors: false, where: "", outside: "The door to the hall is in the middle of the west wall." });
    await told("You slip into the office.");
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.match(painted[0].body, /has to fit: The door to the hall is in the middle of the west wall[^]*small office/);
    assert.doesNotMatch(painted[0].body, /crates/);
    assert.equal(listKeptMaps(getCurrentLocation(id).id)[0].url, hall.url);
    says({ map: "other", which: 1, moved: "back in the hall" });
    await told("You are back in the hall.");
    assert.equal(getCurrentLocation(id).mapImage.url, hall.url);
  });

  await test("the same room under a new name keeps its picture", async () => {
    const before = getCurrentLocation(id);
    says({ map: "keep" });
    await told("You are among the crates.", { name: "move_party", args: { name: "Crate Hall", layoutDescription: "a hall of crates" } });
    const now = getCurrentLocation(id);
    assert.notEqual(now.id, before.id);
    assert.equal(painted.length, 0);
    assert.equal(now.mapImage.url, before.mapImage.url);
    assert.match(asks()[0], /The map in front of the players shows:[^]*long hall stacked with crates/);
  });

  await test("a spot named into an area on record is that area, with its own map and layout", async () => {
    says({ map: "draw", layout: "A muddy back yard with a well.", moved: "into the back yard" });
    await told("You step out into the back yard.", { name: "move_party", args: { name: "Back Yard of the Manor", partOf: "Old Manor", layoutDescription: "a muddy yard with a well" } });
    const yard = getCurrentLocation(id);
    says({ map: "draw", layout: "A cellar.", moved: "down the stairs" });
    await told("You go down the stairs.", { name: "move_party", args: { name: "Cellar of the Manor", partOf: "Old Manor" } });
    const count = listLocations(id).length;
    assert.notEqual(getCurrentLocation(id).id, yard.id, "a room beside it is a place");
    says({ map: "keep" });
    const args = { name: "The Well in the Back Yard of the Manor", partOf: "Old Manor", layoutDescription: "a mossy well" };
    await told("You lean over the well.", { name: "move_party", args });
    assert.equal(getCurrentLocation(id).id, yard.id);
    assert.equal(getCurrentLocation(id).layoutDescription, "a muddy yard with a well");
    assert.equal(getCurrentLocation(id).mapImage.url, yard.mapImage.url);
    assert.equal(painted.length, 0);
    assert.equal(listLocations(id).length, count);
    assert.match(handleLocationCall(campaign(), "move_party", JSON.stringify({ ...args, visionClear: true }), true, false, true).note, /is a spot in Back Yard of the Manor/);
    says({ map: "draw", layout: "A dripping shaft.", moved: "climb down" });
    await told("You climb down.", { name: "move_party", args: { name: "Well Shaft", partOf: "Old Manor" } });
    assert.equal(getCurrentLocation(id).name, "Well Shaft", "the space below is a place");
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    // The console makes the place a person asks for.
    handleLocationCall(campaign(), "move_party", JSON.stringify({ ...args, visionClear: false }), false, true);
    assert.equal(getCurrentLocation(id).name, args.name);
    handleLocationCall(campaign(), "move_party", JSON.stringify({ name: "Crate Hall", visionClear: false }), false, true);
  });

  await test("the reader is shown the maps of the same house before those visited since", async () => {
    says({ map: "draw", layout: "A fish market.", moved: "to the market" });
    await told("You go to the market.", { name: "move_party", args: { name: "Fish Market" } });
    says({ map: "keep" });
    await told("You are among the crates.", { name: "move_party", args: { name: "Crate Hall" } });
    says({ map: "draw", layout: "A dusty attic.", moved: "up to the attic" });
    await told("You go up to the attic.", { name: "move_party", args: { name: "Attic", partOf: "Old Manor" } });
    const listed = [...asks()[0].matchAll(/^\d+\. ([^:]+):/gm)].map((match) => match[1]);
    assert.ok(listed.indexOf("Back Yard of the Manor") >= 0 && listed.indexOf("Back Yard of the Manor") < listed.indexOf("Fish Market"), listed.join(", "));
    handleLocationCall(campaign(), "move_party", JSON.stringify({ name: "Crate Hall", visionClear: false }), false, true);
  });

  // A garden's cottage was painted open, bed and hearth in sight, and painted
  // a second time, the other way round, once the party went in.
  await test("a cottage drawn open in its garden gets its own map, built as it was drawn", async () => {
    says({ map: "draw", layout: "A walled garden with a cottage at its south end.", moved: "into the garden" });
    await told("You step into the garden.", { name: "move_party", args: { name: "Bee Garden" } });
    const garden = getCurrentLocation(id);
    says({ map: "draw", layout: "A cottage room with a bed.", moved: "into the cottage", drawn: true, outdoors: true, where: "A round room, its door north, a hearth in the west, a bed in the east." });
    await told("You go into the cottage.", { name: "move_party", args: { name: "The Cottage", partOf: "Bee Garden" } });
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.equal(looks(), 1);
    assert.match(painted[0].body, /has to match: A round room[^]*a bed in the east[^]*A cottage room with a bed/);
    assert.notEqual(getCurrentLocation(id).mapImage.url, garden.mapImage.url);
    assert.equal(getLocation(garden.id).mapImage.prompt, garden.mapImage.prompt);
  });

  await test("a room an indoor map already shows gets no map of its own, and the next read knows", async () => {
    const before = getCurrentLocation(id).mapImage;
    says({ map: "draw", layout: "A pantry with jars.", moved: "into the pantry", drawn: true, outdoors: false, where: "The pantry, a square room with shelves in the north." });
    await told("You go into the pantry.", { name: "move_party", args: { name: "The Pantry", partOf: "Bee Garden" } });
    assert.equal(painted.length, 0);
    assert.equal(looks(), 2, "the cottage they came from and the garden around it");
    assert.equal(getCurrentLocation(id).name, "The Pantry");
    assert.equal(getCurrentLocation(id).mapImage.url, before.url);
    says({ map: "keep" });
    await told("You look at the jars.");
    assert.match(asks()[0], /in front of the players shows: [^]*shelves in the north/);
    assert.equal(looks(), 0, "a map that stays is not looked at");
  });

  await test("a house whose roof is closed is painted, true to its outside", async () => {
    says({ map: "draw", layout: "A shed full of tools.", moved: "into the shed", drawn: false, where: "", outside: "A round shed with its door in the north." });
    await told("You go into the shed.", { name: "move_party", args: { name: "The Shed", partOf: "Bee Garden" } });
    assert.equal(painted.length, 1);
    assert.match(painted[0].body, /has to fit: A round shed with its door in the north[^]*shed full of tools/);
    handleLocationCall(campaign(), "move_party", JSON.stringify({ name: "Crate Hall", visionClear: false }), false, true);
  });

  // Seen from the yard, entered by the stairs: the map in front shows none of it.
  await test("the other maps of the house are looked at too, each once", async () => {
    says({ map: "draw", layout: "A kitchen with a long table.", moved: "into the kitchen", drawn: true, outdoors: true, where: "A narrow kitchen with its hearth in the north." });
    await told("You come down into the kitchen.", { name: "move_party", args: { name: "Kitchen", partOf: "Bee Garden" } });
    assert.equal(looks(), 3, "the shed they came from, the garden and its cottage, each picture once");
    assert.deepEqual(painted.map((entry) => entry.kind), ["new"]);
    assert.match(painted[0].body, /has to match: A narrow kitchen with its hearth in the north/);
    handleLocationCall(campaign(), "move_party", JSON.stringify({ name: "Crate Hall", visionClear: false }), false, true);
  });

  await test("a door opened under one name is open under the other", async () => {
    const here = getCurrentLocation(id);
    says({ map: "change", change: "The skylight is broken." });
    await told("The skylight shatters.");
    const now = getCurrentLocation(id).mapImage.url;
    assert.notEqual(now, here.mapImage.url);
    assert.equal(listLocations(id).find((place) => place.name === "The Warehouse").mapImage.url, now);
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
    await turn("You are down in the vault now.", { map: "draw", layout: "A vault with nine stone pillars.", moved: "down in the vault now" });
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
    for (const ask of asks()) assert.match(ask, /The map in front of the players shows:[^]*nine stone pillars/);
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
