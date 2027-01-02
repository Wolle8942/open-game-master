// A new map is painted over a ground plan the storyteller wrote, and the
// fight there stands on the plan (src/lib/dm/place-plan.ts). First the plan by
// itself: what is read, what it is as a board, how it is found again on the
// picture. Then the whole way, with the scripted fake program writing the
// plan and a stand-in for the images API that keeps to it, or does not.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-place-plan-"));
const scriptFile = path.join(dir, "script.json");
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.HARNESS_FAKE = "1";
process.env.HARNESS_FAKE_SCRIPT = scriptFile;
process.env.DM_THINKING = "0";
const home = process.cwd();
process.chdir(dir);
register("./lib/register-alias.mjs", new URL(`file://${path.join(home, "scripts", "x.mjs")}`));

const logic = await import("../src/lib/battlemap/place-plan-logic.ts");
const { decodePicture, encodePng, imageVariantsSettled } = await import("../src/lib/image-variants.ts");
const { MAP_NO_TEXT } = await import("../src/lib/art-direction.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { createCampaign, getCampaignById, setCampaignStatus, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { getCurrentLocation } = await import("../src/lib/db/locations.ts");
const { handleLocationCall } = await import("../src/lib/dm/turn-location.ts");
const { enqueueLocationMap } = await import("../src/lib/dm/maps.ts");
const { readPlaceBoard } = await import("../src/lib/dm/place-board.ts");
const { enqueueMediaJob } = await import("../src/lib/media-queue.ts");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

const TAPROOM = {
  setting: "indoors",
  areas: [
    { floor: "wood", shape: [[3, 3], [12, 3], [15, 5], [15, 12], [5, 13], [3, 11]] },
    { floor: "stone", shape: { at: [18.5, 8], size: [5, 6], angle: 0 } },
  ],
  houses: [], water: [],
  doors: [[2.5, 7], [15.5, 8]],
  things: [["table", 7, 7, 2, 1, 30], ["counter", 13.5, 8, 1, 4, 0], ["barrel", 19, 9, 0.9, 0.9, 0], ["fireplace", 8, 3.5, 2, 1, 0], ["sofa", 6, 10, 2, 1, 0]],
};
const STREET = {
  setting: "street", areas: [], water: [],
  houses: [{ at: [5, 1], size: [13, 6], angle: 5 }, { at: [19.5, 14], size: [12, 6], angle: 4 }],
  doors: [[5, 4]], things: [["cart", 7, 8, 2.4, 1.4, 14], ["crate", 3, 1, 1, 1, 0]],
};
const read = (plan) => logic.parsePlan(JSON.stringify(plan));
const rows = (board) => board.terrain.match(new RegExp(`.{${board.width}}`, "g"));
// The square of the sheet, as the board has it.
const at = (board, x, y) => rows(board)[y - board.row][x - board.column];

try {
  await test("a plan is read with its slants and rounds, and what is no part of one is left out", () => {
    const plan = read(TAPROOM);
    assert.deepEqual(plan.things.map((thing) => thing.kind), ["table", "counter", "barrel", "fireplace"], "a sofa is nothing the plan knows");
    assert.equal(plan.things[0].angle, 30);
    const street = read(STREET);
    assert.deepEqual(street.things.map((thing) => thing.kind), ["cart"], "a crate inside a house is gone");
    assert.ok(logic.parsePlan(`Here it is:\n${JSON.stringify(TAPROOM)}\nDone.`), "words around it do not hurt");
  });

  await test("an answer nobody could fight on is no plan", () => {
    assert.equal(logic.parsePlan("no idea"), null);
    assert.equal(logic.parsePlan('{"setting":"indoors"}'), null);
    const halves = [[2, 2, 11, 13], [12, 2, 21, 13]].map(([l, t, r, b]) => ({ floor: "wood", shape: [[l, t], [r, t], [r, b], [l, b]] }));
    assert.ok(read({ ...TAPROOM, areas: halves, things: [], doors: [[11.5, 7]] }));
    assert.equal(read({ ...TAPROOM, areas: halves, things: [], doors: [[1.5, 7]] }), null, "half of it is out of reach");
  });

  await test("the board is the plan's: walls, corners cut off, doors, cover", () => {
    const board = logic.planBoard(read(TAPROOM));
    assert.equal(board.setting, "indoors");
    assert.equal(at(board, 2, 7), "+");
    assert.equal(at(board, 15, 8), "+");
    assert.equal(at(board, 6, 9), ".");
    assert.equal(at(board, 14, 3), "#", "the corner cut off is wall");
    assert.equal(at(board, 16, 5), "#", "a round room has no corners");
    assert.notEqual(at(board, 13, 8), ".", "the counter stands in the way");
    const street = logic.planBoard(read(STREET));
    assert.deepEqual([street.width, street.height, at(street, 3, 1), at(street, 3, 9)], [24, 16, "#", "."]);
  });

  await test("a house has straight walls and is turned as a whole, with what is built onto it", () => {
    const outline = (house) => read({ ...STREET, houses: [house], doors: [], things: [] }).houses[0].points;
    // How far each corner is from a right angle.
    const bends = (points) => points.map((point, index) => {
      const [before, after] = [points.at(index - 1), points[(index + 1) % points.length]];
      const [a, b] = [[before[0] - point[0], before[1] - point[1]], [after[0] - point[0], after[1] - point[1]]];
      return Math.abs(a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b) || 1);
    });
    const plain = outline({ at: [8, 4], size: [10, 6], angle: 7 });
    assert.equal(plain.length, 4);
    assert.ok(bends(plain).every((bend) => bend < 1e-6));
    const winged = outline({ at: [8, 4], size: [10, 6], angle: 0, parts: [["wing", "south", 3, 4, 3], ["wing", "roof", 0, 1, 1]] });
    const hold = (x, y) => winged.some(([px, py]) => Math.abs(px - x) < 1e-6 && Math.abs(py - y) < 1e-6);
    assert.ok(hold(9, 10) && hold(13, 10) && hold(3, 7) && !hold(3, 10), JSON.stringify(winged));
    const west = outline({ at: [8, 4], size: [10, 6], angle: 0, parts: [["tower", "west", 1, 2, 1]] });
    assert.ok(west.some(([x, y]) => Math.abs(x - 2) < 1e-6 && Math.abs(y - 5) < 1e-6), "a tower down the west side");
    const kinked = outline([[1, 1], [11, 1], [11, 4], [9, 5], [7, 5.5], [1, 5]]);
    assert.equal(kinked.length, 4, "an outline with kinks comes to a box");
    assert.ok(bends(kinked).every((bend) => bend < 1e-6));
  });

  await test("trees are drawn as uneven crowns, no two alike and none a disc with a rim", () => {
    const wood = read({
      setting: "nature", houses: [], water: [], doors: [],
      areas: [{ floor: "grass", shape: [[-1, -1], [25, -1], [25, 17], [-1, 17]] }],
      things: [["tree", 6, 8, 3, 3, 0], ["tree", 16, 8, 3, 3, 0]],
    });
    const sheet = logic.drawPlan(wood);
    const pixel = (x, y) => [...sheet.data.subarray((Math.floor(y * 64) * sheet.width + Math.floor(x * 64)) * 4).subarray(0, 3)].join();
    const grass = pixel(1, 1);
    // How far each crown reaches, all the way round.
    const [one, two] = [6, 16].map((x) => Array.from({ length: 24 }, (_, turn) => {
      let far = 0;
      while (far < 3 && pixel(x + Math.cos((turn / 24) * 6.283) * far, 8 + Math.sin((turn / 24) * 6.283) * far) !== grass) far += 0.05;
      return far;
    }));
    for (const reach of [one, two]) {
      assert.ok(Math.max(...reach) - Math.min(...reach) > 0.2, `${reach}`);
      assert.ok(Math.min(...reach) > 1 && Math.max(...reach) < 2, "it still covers the ground the plan gives it");
    }
    assert.notDeepEqual(one, two);
    assert.match(logic.paintedPlanPrompt(wood, "a road"), /only the crown/);
    assert.doesNotMatch(logic.paintedPlanPrompt(read(TAPROOM), "a taproom"), /only the crown/);
  });

  await test("a painter that takes every word literally is told only what is there", () => {
    const place = { name: "the Ford", layout: "An inn's taproom.", look: "ink and watercolor", people: "" };
    const order = logic.shownPlanPrompt(read(TAPROOM), place);
    assert.match(order, /^Repaint this ground plan[^]*exactly \d+ doors?[^]*An inn's taproom\.[^]*ink and watercolor/);
    assert.doesNotMatch(order, /\b(no|not|never|without)\b|blank paper|undefined/i);
    assert.doesNotMatch(order, /seen from directly above: /, "nobody is there");
    assert.match(logic.shownPlanPrompt(read(TAPROOM), { ...place, people: "two guards" }), /two guards/);
    const wood = logic.shownPlanPrompt({ setting: "nature", areas: [], houses: [], water: [], doors: [], things: [{ kind: "log", x: 5, y: 5, w: 2, h: 0.6, angle: 0 }] }, place);
    assert.doesNotMatch(wood, /\b(walls?|doors?)\b/, "a wood told of walls gets some");
  });

  await test("a table turned a little keeps its lean for a view that builds it", () => {
    const plan = read(TAPROOM);
    const { things } = logic.planFurniture(plan, logic.planBoard(plan));
    const table = things.find((thing) => thing.kind === "table");
    assert.equal(table.lean, 30);
    assert.equal(things.find((thing) => thing.kind === "fireplace").lean, undefined);
  });

  // A picture as full of small things as a painted one, and of no plan.
  const ownPicture = () => {
    const [width, height] = [1536, 1024];
    const data = new Uint8ClampedArray(width * height * 4);
    for (let index = 0; index < width * height; index += 1) {
      const [x, y] = [Math.floor((index % width) / 37), Math.floor(index / width / 29)];
      const tone = (x * x * 31 + y * y * 57 + x * y * 17) % 200;
      data.set([tone, tone, tone, 255], index * 4);
    }
    return { width, height, data };
  };
  // The painter likes to enlarge a plan with paper around it by a tenth.
  const enlarged = (drawing, by) => {
    const { width, height, data } = drawing;
    const out = new Uint8ClampedArray(data.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const from = (Math.min(height - 1, Math.max(0, Math.round(height / 2 + (y - height / 2) / by))) * width + Math.min(width - 1, Math.max(0, Math.round(width / 2 + (x - width / 2) / by)))) * 4;
        out.set(data.subarray(from, from + 4), (y * width + x) * 4);
      }
    }
    return { width, height, data: out };
  };
  await test("the plan is found again on the picture, also when it came back larger", () => {
    const plan = read(TAPROOM);
    const drawing = logic.drawPlan(plan);
    const same = logic.planOnPicture(plan, drawing);
    assert.ok(Math.abs(same.squareWidth - 64) < 1 && Math.abs(same.x) < 12 && Math.abs(same.y) < 12, JSON.stringify(same));
    const larger = logic.planOnPicture(plan, enlarged(drawing, 1.1));
    assert.ok(Math.abs(larger.squareWidth - 70.4) < 1.2, JSON.stringify(larger));
    assert.ok(Math.abs(larger.x + 768 * 0.1) < 14, JSON.stringify(larger));
    assert.equal(logic.planOnPicture(plan, ownPicture()), null, "another picture is not taken for it");
  });

  // ---- the whole way ----
  const painted = [];
  let paint = "plan";
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const kind = req.url === "/v1/images/edits" ? "over a plan" : "from words";
    painted.push({ kind, body: body.toString("latin1") });
    res.setHeader("content-type", "application/json");
    if (kind === "over a plan" && paint === "refuse") {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: { message: "busy" } }));
      return;
    }
    let png;
    if (kind === "over a plan" && paint === "plan") {
      const start = body.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      png = body.subarray(start, body.indexOf("IEND", start) + 8);
    } else {
      png = Buffer.from(await encodePng(ownPicture()));
    }
    res.end(JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }));
  });
  server.keepAliveTimeout = 0;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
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
  const asks = () => globalThis.__odmFakeHarnessLog.filter((entry) => entry.kind === "prompt").length;
  let count = 0;
  const arrive = async (answer, how) => {
    count += 1;
    says(answer);
    paint = how;
    painted.length = 0;
    globalThis.__odmFakeHarnessLog = [];
    handleLocationCall(campaign(), "move_party", JSON.stringify({ visionClear: true, name: `Taproom ${count}`, layoutDescription: "a taproom" }), true, false, true);
    enqueueLocationMap(campaign(), getCurrentLocation(id).id, { map: "draw", layout: "A taproom with a slanted corner.", people: "", inside: true, moved: "" });
    await enqueueMediaJob(`drain ${count}`, async () => {});
    return getCurrentLocation(id).mapImage;
  };
  fs.mkdirSync(path.join(dir, "public", "uploads"), { recursive: true });
  const quiet = async (run) => {
    const { error, warn } = console;
    console.error = console.warn = () => {};
    try { return await run(); } finally { Object.assign(console, { error, warn }); }
  };

  await test("a new map is painted over its plan and brings its board and furniture along", async () => {
    const image = await arrive(TAPROOM, "plan");
    assert.deepEqual(painted.map((entry) => entry.kind), ["over a plan"]);
    assert.match(painted[0].body, /Paint this exact ground plan[^]*no living animal[^]*A taproom with a slanted corner/);
    assert.ok(image.prompt.includes(MAP_NO_TEXT) && !image.prompt.includes("ground plan"), "the picture is remembered by what it shows");
    const board = logic.planBoard(read(TAPROOM));
    assert.deepEqual([image.board.width, image.board.height, image.board.terrain], [board.width, board.height, board.terrain]);
    assert.ok(image.board.furniture.things.some((thing) => thing.kind === "table"));
    const cut = await decodePicture(fs.readFileSync(path.join(dir, "public", image.board.path)));
    assert.ok(Math.abs(cut.width / cut.height - board.width / board.height) < 0.02);
    const before = asks();
    await readPlaceBoard(campaign(), getCurrentLocation(id).id);
    assert.equal(asks(), before, "nothing is read off it when a fight starts");
  });

  await test("without a plan the map is painted from its words", async () => {
    const image = await quiet(() => arrive("no idea", "plan"));
    assert.deepEqual(painted.map((entry) => entry.kind), ["from words"]);
    assert.equal(image.board, undefined, "its board is read when a fight starts");
  });

  await test("a painter that refuses the plan paints from the words", async () => {
    const image = await quiet(() => arrive(TAPROOM, "refuse"));
    assert.equal(painted.at(-1).kind, "from words");
    assert.ok(image.url && image.board === undefined);
  });

  await test("a painter that went its own way keeps its map, and the board is read off it", async () => {
    const image = await quiet(() => arrive(TAPROOM, "own way"));
    assert.deepEqual(painted.map((entry) => entry.kind), ["over a plan"]);
    assert.ok(image.url && image.board === undefined);
  });

  await imageVariantsSettled();
  server.close();
  console.log(`\n${passed} passed`);
} finally {
  process.chdir(home);
  removeTempDir(dir);
}
