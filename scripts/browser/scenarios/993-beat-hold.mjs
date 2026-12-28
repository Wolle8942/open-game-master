// A foe fell on every screen as the dice landed, some ten seconds before the
// narrator said so. What a blow did now waits until the passage telling it
// has been read aloud, on the screen that reads it and on the TV, while the
// fight goes on around it (beat-hold-logic.ts).
//
// A stand-in narrator lets a rock fall on one of two goblins and keeps its
// story back until the scenario lets it go; a stand-in voice reads it.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { check, eventually } from "../lib.mjs";

const COIN = path.resolve(import.meta.dirname, "../../../node_modules/@3d-dice/dice-box-threejs/public/sounds/dicehit/dicehit_coin1.mp3");
const STORY = "The rock comes down with a crack, and where the goblin stood there is only dust and a broken spear.";

function standIn() {
  const clip = Buffer.concat(Array(30).fill(fs.readFileSync(COIN)));
  const state = { foe: "", used: false, voice: true, tell: () => undefined };
  const wait = () => new Promise((resolve) => (state.tell = resolve));
  let letGo = wait();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      if (req.url === "/v1/audio/speech") {
        res.writeHead(state.voice ? 200 : 500, { "Content-Type": state.voice ? "audio/mpeg" : "text/plain" });
        res.end(state.voice ? clip : "no voice");
        return;
      }
      if (!req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const story = (body.tools ?? []).some((tool) => tool.function?.name === "apply_damage");
      const call = story && !state.used;
      if (call) state.used = true;
      const told = !call && (story || (body.messages ?? []).some((message) => message.role === "tool"));
      if (told) await letGo;
      const args = { enemyId: state.foe, dice: "12d6", type: "bludgeoning", source: "environment", reason: "A falling rock." };
      const tool_calls = [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: "apply_damage", arguments: JSON.stringify(args) } }];
      const said = call ? { tool_calls } : { content: told ? STORY : "{}" };
      const finish_reason = call ? "tool_calls" : "stop";
      if (body.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: said, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason }] })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: said.content ?? "", ...(call ? { tool_calls } : {}) }, finish_reason }] }));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        aim: (foe, voice) => {
          Object.assign(state, { foe, voice, used: false });
          letGo = wait();
        },
        tell: () => state.tell(),
        close: () => (state.tell(), server.close()),
      }),
    ),
  );
}

export default {
  name: "beat-hold",
  viewports: ["desktop"],
  app: false,
  async run(t) {
    const { page, api, base, ids } = t;
    const table = `${base}/api/campaigns/${ids.beatTable}`;
    const model = await standIn();
    const before = await (await api.get(`${base}/api/admin/settings`)).json();
    const previous = { ttsProvider: before.speech?.ttsProvider ?? "", kokoroUrl: before.speech?.kokoroUrl ?? "" };
    const tv = await page.context().newPage();
    try {
      check((await api.patch(`${base}/api/admin/settings`, { data: { speech: { ttsProvider: "kokoro", kokoroUrl: model.url } } })).ok(), "the stand-in voice is set");
      check((await api.patch(`${table}/settings`, { data: { ttsEnabled: true, dmMode: "steered" } })).ok(), "the table is read aloud, and a person steers it");
      check((await api.patch(`${table}/story-settings`, { data: { textProvider: "custom", customBaseUrl: `${model.url}/v1`, customModel: "stand-in" } })).ok(), "the stand-in narrator is set");
      await page.addInitScript(() => {
        window.odmPlayed = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
          if (/generated-audio/.test(this.src)) {
            window.odmPlayed.push("start");
            this.addEventListener("ended", () => window.odmPlayed.push("end"), { once: true });
          }
          return play.call(this);
        };
      });
      await t.open(`/campaigns/${ids.beatTable}`);
      await tv.goto(`${base}/campaigns/${ids.beatTable}/table`);
      // One ring for each figure standing on the board.
      const standing = async (screen) => screen.locator("[data-health-ring]").locator("visible=true").count();
      const both = async () => [await standing(page), await standing(tv)].join(" ");
      await eventually(async () => (await both()) === "4 4", { timeoutMs: 30_000, label: "the hero and three goblins on both screens" });
      await page.mouse.click(5, 5);
      await t.tap(page.getByRole("button", { name: "Hand on the turn" }).locator("visible=true").first());

      const foes = (await (await api.get(table)).json()).encounter.enemies;
      const alive = async () => (await (await api.get(table)).json()).encounter.enemies.filter((enemy) => enemy.status === "alive").length;
      const words = page.getByText("only dust and a broken spear", { exact: false });

      model.aim(foes[0].name, true);
      check((await api.post(`${table}/actions`, { data: { content: "I kick the loose rock above them.", kind: "do" } })).ok(), "the action is taken");
      await eventually(async () => (await alive()) === 2, { timeoutMs: 40_000, label: "the server settling the blow" });
      await page.waitForTimeout(2_500);
      check((await both()) === "4 4", "the goblin stands on both screens while the narrator writes");
      await t.shot("writing");
      model.tell();
      await eventually(() => page.evaluate(() => window.odmPlayed.includes("start")), { timeoutMs: 40_000, label: "the passage being read" });
      await page.waitForTimeout(1_000);
      check(await page.evaluate(() => !window.odmPlayed.includes("end")), "the clip is still playing");
      check((await both()) === "4 4", "the goblin stands on both screens while the passage is read");
      check((await words.count()) === 0, "the passage cannot be read ahead of the voice");
      await t.shot("reading");
      await eventually(() => page.evaluate(() => window.odmPlayed.includes("end")), { timeoutMs: 40_000, label: "the passage read to its end" });
      await eventually(async () => (await both()) === "3 3", { timeoutMs: 4_000, label: "the goblin fallen on both screens" });
      await eventually(() => words.count(), { timeoutMs: 3_000, label: "the passage in the transcript" });
      await t.shot("told");

      // The voice breaks down: the outcome shows with the text all the same.
      model.aim(foes[1].name, false);
      check((await api.post(`${table}/actions`, { data: { content: "I kick another one down.", kind: "do" } })).ok(), "the next action is taken");
      await eventually(async () => (await alive()) === 1, { timeoutMs: 40_000, label: "the server settling the second blow" });
      await page.waitForTimeout(1_500);
      check((await both()) === "3 3", "the second goblin stands until it is told");
      model.tell();
      await eventually(async () => (await both()) === "2 2", { timeoutMs: 60_000, label: "the second goblin fallen without a voice" });
    } finally {
      await tv.close();
      await api.patch(`${base}/api/admin/settings`, { data: { speech: previous } });
      await api.patch(`${table}/story-settings`, { data: { textProvider: "none" } }).catch(() => undefined);
      model.close();
    }
  },
};
