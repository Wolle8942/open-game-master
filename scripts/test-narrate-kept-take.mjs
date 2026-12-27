// Asking for a passage's voice (POST messages/<id>/narrate) costs a render
// only when there is no take to answer with. A client knows the takes of the
// passages its snapshot carried, so an older passage's replay asks the server,
// and each such click used to be rendered, and billed, once more.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { suite } from "./lib/enforce-harness.mjs";
import { call } from "./lib/enforce-campaign.mjs";
import { openWorld } from "./lib/enforce-world.mjs";

process.env.TTS_PROVIDER = "kokoro";
process.env.KOKORO_URL = "http://speech.test";
const home = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "odm-kept-take-"));
process.chdir(scratch);

let renders = 0;
let refuse = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.startsWith("http://speech.test")) return realFetch(input, init);
  if (!url.endsWith("/audio/speech")) return Response.json({ voices: ["af_heart"] });
  renders += 1;
  return refuse ? new Response("no", { status: 500 }) : new Response("mp3");
};

const { test, finish } = suite("test-narrate-kept-take");
const { mintSession } = await import("../src/lib/auth.ts");
const { allocateSeq } = await import("../src/lib/db/campaigns.ts");
const { insertCampaignMessage } = await import("../src/lib/db/messages.ts");
const { narrationAudioPath } = await import("../src/lib/tts.ts");
const route = await import("../src/app/api/campaigns/[campaignId]/messages/[messageId]/narrate/route.ts");

const world = await openWorld({});
const { campaignId } = world;
globalThis.__odmTestToken = mintSession(world.campaign().ownerUserId).token;
const passage = (content) => insertCampaignMessage({ campaignId, seq: allocateSeq(campaignId), authorType: "dm", content });
const ask = (message) => call(route, "POST", undefined, { campaignId, messageId: message.id });

await test("a passage without a take is rendered, and answered from disk from then on", async () => {
  const message = passage("The gate stands open.");
  const first = await ask(message);
  assert.equal(first.status, 200, JSON.stringify(first.json));
  assert.equal(renders, 1);
  const again = await ask(message);
  assert.equal(again.status, 200);
  assert.equal(again.json.url, first.json.url);
  assert.equal(renders, 1, "the second ask is not rendered");
});

await test("a take from before a restart is kept too", async () => {
  const message = passage("The lamp goes out.");
  const file = narrationAudioPath(campaignId, message.id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "old take");
  renders = 0;
  assert.equal((await ask(message)).status, 200);
  assert.equal(renders, 0);
  assert.equal(fs.readFileSync(file, "utf8"), "old take");
});

await test("a passage whose render failed is asked for again", async () => {
  const message = passage("Somebody knocks twice.");
  refuse = true;
  assert.equal((await ask(message)).status, 502);
  refuse = false;
  renders = 0;
  assert.equal((await ask(message)).status, 200);
  assert.equal(renders, 1);
});

globalThis.fetch = realFetch;
process.chdir(home);
fs.rmSync(scratch, { recursive: true, force: true });
finish();
