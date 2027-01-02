// A fight is fought on the place's painted map (src/lib/dm/place-board.ts):
// the grid is laid on the room's walls, a model's blocks become the board,
// and a map nothing can be read from leaves the generated board. The scripted
// fake program reads; a stand-in for the OpenAI images API paints.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { removeTempDir } from "./lib/remove-temp-dir.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "odm-place-board-"));
const scriptFile = path.join(dir, "script.json");
process.env.SQLITE_DB_PATH = path.join(dir, "test.sqlite");
process.env.DB_ENCRYPTION_KEY = randomBytes(32).toString("hex");
process.env.HARNESS_FAKE = "1";
process.env.HARNESS_FAKE_SCRIPT = scriptFile;
process.env.DM_THINKING = "0";
const home = process.cwd();
process.chdir(dir);
register("./lib/register-alias.mjs", new URL(`file://${path.join(home, "scripts", "x.mjs")}`));

const logic = await import("../src/lib/battlemap/place-board-logic.ts");
const { knownFurniture, parseFurniture } = await import("../src/lib/battlemap/place-furniture-logic.ts");
const { readFurniture, wantsFurniture } = await import("../src/lib/dm/place-furniture.ts");
const { spawnsOnGround } = await import("../src/lib/battlemap/generate.ts");
const { completionPictures } = await import("../src/lib/harness/render.ts");
const { decodePicture, encodePng, imageVariantsSettled } = await import("../src/lib/image-variants.ts");
const { saveGlobalConfig } = await import("../src/lib/db/app-settings.ts");
const { createUser } = await import("../src/lib/db/users.ts");
const { createCampaign, getCampaignById, setCampaignStatus, updateStorySettings } = await import("../src/lib/db/campaigns.ts");
const { createSheet } = await import("../src/lib/db/sheets.ts");
const { createSheetSchema } = await import("../src/lib/schemas/sheet.ts");
const { createEncounter, endEncounter, getActiveEncounter } = await import("../src/lib/db/encounters.ts");
const { getBattleMapForEncounter, getExplored, listTokens } = await import("../src/lib/db/battle-maps.ts");
const { getCurrentLocation, setLocationLinks, setLocationMap } = await import("../src/lib/db/locations.ts");
const { handleLocationCall } = await import("../src/lib/dm/turn-location.ts");
const { createBattleMapForEncounter } = await import("../src/lib/dm/map-tools.ts");
const { startFightAgainst } = await import("../src/lib/dm/encounter-tools.ts");
const { readPlaceBoard } = await import("../src/lib/dm/place-board.ts");
const { listUtilityCalls } = await import("../src/lib/dm/call-tracker.ts");
const { createDmTurn } = await import("../src/lib/db/dm-turns.ts");
const { dispatchAdjudication } = await import("../src/lib/dm/invoke-dispatch.ts");
const { enqueueDmJob } = await import("../src/lib/dm/queue.ts");
const { moveToken } = await import("../src/lib/db/battle-maps.ts");
const { settleTurnMap } = await import("../src/lib/dm/map-read.ts");
const { enqueueMediaJob } = await import("../src/lib/media-queue.ts");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok: ${name}`);
}

// A room of 12 by 8 squares, 24 pixels each, its floor from (40, 30): red
// where a wall is, green where the floor is, a blue guest on the floor.
const WIDTH = 480;
const HEIGHT = 320;
const SQUARE = 24;
const ROOM = { left: 40, top: 30, right: 40 + 12 * SQUARE, bottom: 30 + 8 * SQUARE };
function sheet(guest) {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let at = 0; at < data.length; at += 4) {
    const x = (at / 4) % WIDTH;
    const y = Math.floor(at / 4 / WIDTH);
    const inside = x >= ROOM.left && x < ROOM.right && y >= ROOM.top && y < ROOM.bottom;
    const seated = guest && x >= 160 && x < 184 && y >= 102 && y < 126;
    data.set(seated ? [0, 0, 255, 255] : inside ? [0, 200, 0, 255] : [200, 0, 0, 255], at);
  }
  return { data, width: WIDTH, height: HEIGHT };
}
const painted = [];
let paints = true;
const server = http.createServer(async (req, res) => {
  req.resume();
  await new Promise((done) => req.on("end", done));
  painted.push(req.url);
  res.setHeader("content-type", "application/json");
  if (!paints) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: { message: "no" } }));
    return;
  }
  res.end(JSON.stringify({ data: [{ b64_json: Buffer.from(await encodePng(sheet(false))).toString("base64") }] }));
});
server.keepAliveTimeout = 0;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

// One answer that holds both questions' fields: the fake program says the
// same thing to every question. In the pixels of the picture it is shown.
const shown = logic.SHOWN_WIDTH / WIDTH;
const frame = { square: 26 * shown, left: ROOM.left * shown, top: ROOM.top * shown, right: ROOM.right * shown, bottom: ROOM.bottom * shown };
// The grid starts 8 pixels left of the picture and 6 below its top, so the
// room is columns 2 to 13 and rows 1 to 8.
const blocks = { floor: [[2, 1, 13, 8]], wall: [[7, 1, 7, 6]], rough: [[4, 3, 5, 4]], low: [[10, 2, 12, 2]], door: [[1, 4, 1, 4]], lights: [[3, 2]] };

try {
  await test("the grid's lines fall on the room's walls, whatever the square was guessed at", () => {
    for (const square of [22, 24, 26]) {
      const grid = logic.gridFor({ square, ...ROOM }, WIDTH, HEIGHT);
      const across = (ROOM.left - grid.x) / grid.squareWidth;
      const down = (ROOM.bottom - grid.y) / grid.squareHeight;
      assert.ok(Math.abs(across - Math.round(across)) < 1e-9 && Math.abs(down - Math.round(down)) < 1e-9, `${square}`);
      assert.ok(Math.abs(grid.columns * grid.squareWidth - WIDTH) <= grid.squareWidth * 1.5);
    }
    const loose = logic.gridFor({ square: 1, left: 0, top: 0, right: 0, bottom: 0 }, WIDTH, HEIGHT);
    assert.ok(loose.columns <= 36 && loose.x === 0, "no room and a wild guess still give a grid");
  });

  await test("an answer becomes a board cut to its ground, and nonsense becomes none", () => {
    const read = logic.parseBoard(JSON.stringify(blocks), { columns: 19, rows: 13 });
    const rows = read.terrain.match(new RegExp(`.{${read.width}}`, "g"));
    assert.deepEqual(rows, [
      "###############",
      "##.....#......#",
      "##.....#..|||.#",
      "##..,,.#......#",
      "#+..,,.#......#",
      "##.....#......#",
      "##.....#......#",
      "##............#",
      "##............#",
      "###############",
    ]);
    assert.deepEqual([read.column, read.row, read.people], [0, 0, false]);
    for (const reply of ["", "no map here", '{"none":true}', '{"floor":[[0,0,2,2]]}', '{"floor":"all"}']) {
      assert.equal(logic.parseBoard(reply, { columns: 19, rows: 13 }), null, reply);
    }
    assert.equal(logic.parseFrame('{"none":true}'), null);
    assert.equal(logic.parseFrame('{"square":0}'), null);
  });

  await test("both sides start on ground they can reach each other on", () => {
    // A closed cupboard on the right is floor too, but nobody starts in it.
    const terrain = ["############", "#.......#..#", "+.......#..#", "#.......#..#", "############"].join("");
    const ground = { terrain, width: 12, height: 5, theme: "interior" };
    for (let seed = 0; seed < 20; seed += 1) {
      const spawns = spawnsOnGround(ground, { seed, pcCount: 4, enemyCount: 4 });
      const all = [...spawns.pcSpawns, ...spawns.enemySpawns];
      assert.equal(new Set(all.map(({ x, y }) => `${x},${y}`)).size, 8);
      for (const { x, y } of all) assert.ok(terrain[y * 12 + x] === "." && x < 8, `${x},${y}`);
    }
    assert.equal(spawnsOnGround(ground, { seed: 1, pcCount: 20, enemyCount: 20 }), null);
  });

  await test("a completion hands its pictures over, and only its own question's", () => {
    const url = "data:image/png;base64,AAAA";
    const asked = (content) => ({ role: "user", content });
    assert.deepEqual(completionPictures([asked([{ type: "image_url", image_url: { url } }, { type: "text", text: "?" }])]), [url]);
    assert.deepEqual(completionPictures([asked([{ type: "image_url", image_url: { url } }]), asked("?")]), []);
    assert.deepEqual(completionPictures([asked([{ type: "image_url", image_url: { url: "https://example.com/a.png" } }])]), []);
  });

  await test("furniture is read in squares of the board, and what is no piece of it is left out", () => {
    const reply = {
      things: [["table", 100, 50, 150, 150, "down"], ["fireplace", 0, 0, 200, 50, "right"], ["sofa", 0, 0, 50, 50, "down"], ["stool", 10, 10, 11, 11], ["table", 0, 0, 750, 500], ["chair", 900, 100, 700, 150]],
      floors: [["wood", 50, 50, 700, 450], ["lava", 0, 0, 100, 100], "stone"],
    };
    const read = parseFurniture(JSON.stringify(reply), { width: 750, height: 500 }, { width: 15, height: 10 });
    assert.deepEqual(read, {
      things: [{ kind: "table", x: 2, y: 1, w: 1, h: 2, turn: 0 }, { kind: "fireplace", x: 0, y: 0, w: 4, h: 1, turn: 1 }, { kind: "chair", x: 14, y: 2, w: 1, h: 1, turn: 0 }],
      floors: [{ kind: "wood", x: 1, y: 1, w: 13, h: 8 }],
    });
    for (const nothing of ["", '{"none":true}', '{"floors":[]}']) assert.equal(parseFurniture(nothing, { width: 750, height: 500 }, { width: 15, height: 10 }), null);
    assert.deepEqual(knownFurniture(read, 15, new Set([15 * 2 + 2])).things.map((entry) => entry.kind), ["table"], "only what stands on explored squares");
  });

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
  const mira = createSheet(id, lead.id, 3, createSheetSchema.parse({
    name: "Mira", race: "human", class: "rogue",
    abilities: { str: 14, dex: 17, con: 13, int: 12, wis: 12, cha: 11 },
    maxHp: 24, ac: 15, hitDice: { die: "d8", total: 3, spent: 0 },
    proficiencies: { saves: ["dex", "int"], skills: [], languages: ["common"], tools: [], armor: [], weapons: [] },
    equipment: [], gold: 5,
  }));
  handleLocationCall(campaign(), "move_party", JSON.stringify({ visionClear: true, name: "The Taproom", layoutDescription: "a taproom" }), true, false, true);
  const place = getCurrentLocation(id);
  const says = (answer) => fs.writeFileSync(scriptFile, JSON.stringify([[{ text: typeof answer === "string" ? answer : JSON.stringify(answer) }]]));
  const hang = async (name, guest = false) => {
    const url = `/generated/${name}.png`;
    fs.mkdirSync(path.join(dir, "public", "generated"), { recursive: true });
    fs.mkdirSync(path.join(dir, "public", "uploads"), { recursive: true });
    fs.writeFileSync(path.join(dir, "public", url), await encodePng(sheet(guest)));
    setLocationMap(place.id, { url, prompt: "a taproom", kind: "map", createdAt: new Date().toISOString() });
    globalThis.__odmFakeHarnessLog = [];
    return url;
  };
  const log = (kind) => globalThis.__odmFakeHarnessLog.filter((entry) => entry.kind === kind);
  const fight = (scene, stands) => {
    const encounter = createEncounter(id, "A brawl");
    const enemies = [1, 2].map((n) => ({ id: `e${n}`, displayName: `Bandit ${n}`, stats: {} }));
    createBattleMapForEncounter(campaign(), encounter, enemies, [mira], undefined, scene, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, stands);
    endEncounter(encounter.id, "won");
    return getBattleMapForEncounter(encounter.id);
  };
  // A fight started as the Game Master starts one.
  const start = () => {
    const open = getActiveEncounter(id);
    if (open) endEncounter(open.id, "won");
    const result = startFightAgainst(campaign(), "bandit", "A brawl");
    assert.ok(!result.error, JSON.stringify(result));
    const { id: fightId } = getActiveEncounter(id);
    return () => getBattleMapForEncounter(fightId);
  };
  const breath = () => new Promise((resolve) => setTimeout(resolve, 20));
  const board = () => getCurrentLocation(id).mapImage.board;

  await test("a map is read once and the fight is fought on it", async () => {
    await hang("one");
    says({ ...frame, ...blocks, people: false });
    await readPlaceBoard(campaign(), place.id);
    assert.deepEqual(log("pictures").map((entry) => entry.detail), [1, 1], "each question carries its picture");
    assert.deepEqual([board().width, board().height], [15, 10]);
    await readPlaceBoard(campaign(), place.id);
    assert.equal(log("pictures").length, 2, "a read map is not read again");

    const cut = await decodePicture(fs.readFileSync(path.join(dir, "public", board().path)));
    const colour = (column, row) => [...cut.data.subarray((Math.floor((row + 0.5) * SQUARE) * cut.width + Math.floor((column + 0.5) * SQUARE)) * 4).subarray(0, 3)];
    assert.deepEqual([colour(2, 1), colour(13, 8), colour(1, 1), colour(14, 8)], [[0, 200, 0], [0, 200, 0], [200, 0, 0], [200, 0, 0]], "the picture lies under its own squares");

    const map = fight();
    assert.equal(map.terrain, board().terrain);
    assert.equal(map.backdrop.path, board().path);
    assert.equal(getExplored(map.id, mira.id, map.width * map.height).size, map.width * map.height);
    assert.equal(listTokens(map.id).length, 3);
    for (const token of listTokens(map.id)) assert.equal(map.terrain[token.y * map.width + token.x], ".", token.name);
  });

  await test("everyone opens where the story has them, on the painted map", () => {
    const map = fight(undefined, ["Mira behind counter", "enemies at entrance"]);
    const at = Object.fromEntries(listTokens(map.id).map((token) => [token.name, token]));
    assert.ok(at.Mira.y === 1 && at.Mira.x >= 10 && at.Mira.x <= 12, JSON.stringify(at.Mira));
    for (const name of ["Bandit 1", "Bandit 2"]) assert.ok(Math.hypot(at[name].x - 1, at[name].y - 4) < 2.5, `${name} ${at[name].x},${at[name].y}`);
  });

  await test("the furniture is asked for only where a view builds it, and stays with the board", async () => {
    assert.equal(wantsFurniture(place.id), false, "no addon here draws a board");
    says({ things: [["table", 0, 0, 1152, 1152 / 15]], floors: [] });
    const { width, height, path: picture } = board();
    await readFurniture(campaign(), place.id);
    assert.deepEqual([board().width, board().height, board().path], [width, height, picture]);
    const [{ kind, w, h }] = board().furniture.things;
    assert.ok(kind === "table" && w === 15 && Math.abs(h - 1) < 0.1, JSON.stringify(board().furniture));
    says('{"none":true}');
    await readFurniture(campaign(), place.id);
    assert.equal(board().furniture, null, "a picture without any is not asked about again");
    assert.equal(logic.parsePlaceBoard({ ...board(), furniture: { things: "all" } }).furniture, null, "one that no longer reads leaves the board");
  });

  await test("the board wears what the picture shows, not open country for a place nobody gave a kind", async () => {
    const worn = async (name, setting, bed) => {
      setLocationLinks(place.id, { ambience: bed ? { bed, music: "" } : null });
      await hang(name);
      says({ ...frame, ...blocks, setting, people: false });
      await readPlaceBoard(campaign(), place.id);
      const map = fight();
      assert.ok(map.backdrop, name);
      return [map.theme, map.outdoors, map.skin?.id || null];
    };
    assert.deepEqual(await worn("s1", "street", null), ["field", true, "town-street"]);
    assert.deepEqual(await worn("s2", "indoors", "town"), ["interior", false, "tavern"]);
    assert.deepEqual(await worn("s3", "indoors", "library"), ["interior", false, "temple"], "a place that says more keeps its own");
    assert.deepEqual(await worn("s4", "nature", null), ["field", true, null]);
    assert.deepEqual(await worn("s5", "", null), ["field", true, "town-street"], "one read before this was asked has houses where it has a door");
    setLocationLinks(place.id, { ambience: null });
  });

  await test("a fight on other ground than the place's is not fought on its map", () => {
    assert.ok(!fight("forest").backdrop);
  });

  await test("a map nothing can be read from leaves the generated board and is not asked about again", async () => {
    await hang("two");
    says('{"none":true}');
    await readPlaceBoard(campaign(), place.id);
    assert.equal(board(), null);
    const map = fight();
    assert.ok(!map.backdrop && map.terrain.includes("."));
    const asked = log("pictures").length;
    await readPlaceBoard(campaign(), place.id);
    assert.equal(log("pictures").length, asked);
  });

  await test("a program that is signed out is asked again later, three times at most", async () => {
    await hang("three");
    fs.writeFileSync(scriptFile, JSON.stringify([[{ fail: "signed-out" }]]));
    const { error } = console;
    console.error = () => {};
    for (let turn = 0; turn < 5; turn += 1) await readPlaceBoard(campaign(), place.id);
    console.error = error;
    assert.equal(board(), undefined);
    assert.ok(!fight().backdrop);
    assert.ok(log("start").length <= 3 * 2, `${log("start").length}`);
  });

  await test("guests are painted out when a fight starts there, once, and stay on the place's map", async () => {
    const url = await hang("four", true);
    says({ ...frame, ...blocks, people: true });
    painted.length = 0;
    await readPlaceBoard(campaign(), place.id);
    await enqueueMediaJob("drain", async () => {});
    assert.deepEqual(painted, [], "reading a map paints nothing");
    const blue = async (file) => {
      const { data } = await decodePicture(fs.readFileSync(path.join(dir, "public", file)));
      return data.some((value, at) => at % 4 === 2 && value === 255 && data[at - 1] === 0 && data[at - 2] === 0);
    };
    const { error } = console;
    console.error = () => {};
    paints = false;
    const crowded = start();
    await breath();
    await enqueueMediaJob("drain", async () => {});
    console.error = error;
    assert.equal(await blue(crowded().backdrop.path), true, "a paint that fails leaves the fight on the map as it is");
    paints = true;
    painted.length = 0;
    const map = start();
    assert.equal(await blue(map().backdrop.path), true, "the fight does not wait");
    await breath();
    await enqueueMediaJob("drain", async () => {});
    assert.deepEqual(painted, ["/v1/images/edits"]);
    assert.equal(await blue(map().backdrop.path), false);
    assert.equal(getCurrentLocation(id).mapImage.url, url);
    assert.equal(await blue(url), true);
    assert.equal(await blue(start()().backdrop.path), false, "the next fight starts on the empty map");
    await breath();
    await enqueueMediaJob("drain", async () => {});
    assert.equal(painted.length, 1, "and nothing is painted for it");
  });

  // Opened through the door every fight a storyteller or a person starts takes.
  const open = (scene, stands) => dispatchAdjudication("start_encounter", JSON.stringify({ enemies: [{ monster: "bandit" }], summary: "A brawl", ...(scene ? { scene } : {}), ...(stands ? { stands } : {}) }), {
    campaign: campaign(), turn: createDmTurn(id, null, "human_dm"), sheets: [mira], sheetsById: new Map([[mira.id, mira]]), realDiceUserIds: new Set(),
  });
  const closeFight = () => {
    const current = getActiveEncounter(id);
    if (current) endEncounter(current.id, "won");
  };
  const asked = () => log("prompt").filter((entry) => entry.detail.includes("battle grid"));

  const fought = () => getBattleMapForEncounter(getActiveEncounter(id).id);
  const settled = async () => {
    for (let look = 0; look < 200 && (look < 2 || listUtilityCalls(id).length); look += 1) await breath();
    assert.deepEqual(listUtilityCalls(id), []);
  };
  const slow = (ms, people = false) => fs.writeFileSync(scriptFile, JSON.stringify([[{ wait: ms }, { text: JSON.stringify({ ...frame, ...blocks, people }) }]]));

  await test("a fight opens at once and moves onto its painted map when that is read, once per map", async () => {
    closeFight();
    await hang("five");
    slow(150);
    await settleTurnMap(campaign(), { id: "t", conversation: [] }, "They sit down.");
    await open("forest");
    await breath();
    assert.equal(asked().length, 0, "neither a turn at the place nor a fight on other ground reads a board");
    closeFight();
    const result = await open();
    assert.ok(!result.error, JSON.stringify(result));
    assert.ok(!fought().backdrop && board() === undefined, "the fight does not wait");
    await breath();
    assert.deepEqual(listUtilityCalls(id).map((call) => call.kind), ["board"], "the table is told a map is coming");
    await settled();
    const map = fought();
    assert.equal(map.backdrop.path, board().path);
    assert.equal(map.terrain, board().terrain);
    const tokens = listTokens(map.id);
    assert.equal(tokens.length, 2);
    assert.equal(new Set(tokens.map((token) => `${token.x},${token.y}`)).size, 2);
    for (const token of tokens) assert.equal(map.terrain[token.y * map.width + token.x], ".", token.name);
    assert.equal(getExplored(map.id, mira.id, map.width * map.height).size, map.width * map.height);
    assert.ok(asked().at(-1).detail.includes("<<<a taproom>>>"), "the reader is told what the map was painted from");
    const before = asked().length;
    closeFight();
    await open();
    assert.ok(fought().backdrop, "a second fight there opens on the kept board");
    await settled();
    assert.equal(asked().length, before);
    closeFight();
  });

  await test("the line-up told as the fight opened holds on the painted map too, by what the reader named", async () => {
    await hang("told");
    fs.writeFileSync(scriptFile, JSON.stringify([[{ wait: 50 }, { text: JSON.stringify({ ...frame, ...blocks, things: [["stairs", 13, 7, 13, 8], ["throne", "x"]], people: false }) }]]));
    const told = await open(undefined, ["Mira at stairs", "bandits at the entrance"]);
    assert.ok(!told.error);
    await settled();
    assert.deepEqual(board().marks.map((mark) => mark.label), ["stairs"]);
    const at = Object.fromEntries(listTokens(fought().id).map((token) => [token.kind, token]));
    assert.ok(fought().backdrop && at.pc.x >= 12 && at.pc.y >= 6, JSON.stringify(at.pc));
    assert.ok(at.enemy.x <= 3 && Math.abs(at.enemy.y - 4) <= 1, JSON.stringify(at.enemy));
    closeFight();
    const untold = await open();
    assert.match(JSON.stringify(untold), /The board holds: door \(\d+,\d+\); stairs/, "a storyteller who said nothing is told what is there");
    await settled();
    closeFight();
  });

  await test("once somebody acted the ground stays, and the next fight has the painted map", async () => {
    await hang("six");
    slow(150);
    await open();
    await breath();
    const { terrain, id: mapId } = fought();
    const [token] = listTokens(mapId);
    moveToken(token.id, token.x, token.y + 1, 1);
    await settled();
    for (let look = 0; look < 200 && board() === undefined; look += 1) await breath();
    assert.equal(fought().terrain, terrain);
    assert.ok(!fought().backdrop && board());
    closeFight();
    await open();
    assert.ok(fought().backdrop);
    closeFight();
  });

  await test("the table stops waiting for the map the moment somebody acts, not when it is read", async () => {
    await hang("acted");
    slow(4000);
    await open();
    await breath();
    assert.deepEqual(listUtilityCalls(id).map((call) => call.kind), ["board"]);
    const [token] = listTokens(fought().id);
    moveToken(token.id, token.x, token.y + 1, 1);
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.deepEqual(listUtilityCalls(id), []);
    assert.equal(board(), undefined, "the read goes on for the next fight");
    for (let look = 0; look < 600 && board() === undefined; look += 1) await breath();
    assert.ok(board() && !fought().backdrop);
    closeFight();
  });

  await test("the ground does not change under a storyteller at work", async () => {
    await hang("seven");
    slow(20);
    let done;
    enqueueDmJob(id, () => new Promise((resolve) => (done = resolve)));
    await open();
    for (let look = 0; look < 100 && board() === undefined; look += 1) await breath();
    await breath();
    assert.ok(board() && !fought().backdrop);
    done();
    await settled();
    assert.ok(fought().backdrop);
    closeFight();
  });

  await test("a question says nothing of a description a map does not have", () => {
    assert.equal(logic.asPainted("What?", ""), "What?");
    assert.equal(logic.asPainted("What?", undefined), "What?");
  });

  console.log(`test-place-board: ${passed} passed`);
} finally {
  await imageVariantsSettled();
  server.close();
  process.chdir(home);
  await removeTempDir(dir);
}
