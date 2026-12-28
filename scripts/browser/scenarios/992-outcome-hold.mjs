// A fight was over on every screen before the narrator began the passage
// that ends it: the line saying so, the summary card, the empty board and
// the order all came with the dice. They now wait until the passage has been
// read aloud, on the screen that reads it and on the TV, which has no sound
// of its own and hears from the other (outcome-hold-logic.ts).
//
// A stand-in narrator ends the fight and then keeps its story back until the
// scenario lets it go; a stand-in voice reads it with a clip of some seconds.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { check, eventually } from "../lib.mjs";

const COIN = path.resolve(import.meta.dirname, "../../../node_modules/@3d-dice/dice-box-threejs/public/sounds/dicehit/dicehit_coin1.mp3");
const STORY = "The last goblin throws down its blade and bolts between the trees, and the clearing falls quiet around you.";

function standIn() {
  const clip = Buffer.concat(Array(75).fill(fs.readFileSync(COIN)));
  let tell;
  const letGo = new Promise((resolve) => (tell = resolve));
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      if (req.url === "/v1/audio/speech") {
        res.writeHead(200, { "Content-Type": "audio/mpeg" });
        res.end(clip);
        return;
      }
      if (!req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      // The follow-up that tells the story comes with no tools at all.
      const ended = (body.messages ?? []).some((message) => message.role === "tool");
      const call = !ended && (body.tools ?? []).some((tool) => tool.function?.name === "end_encounter");
      if (ended) await letGo;
      const content = ended ? STORY : "{}";
      const tool_calls = [{ index: 0, id: "call_end", type: "function", function: { name: "end_encounter", arguments: JSON.stringify({ outcome: "enemies_fled", reason: "They break." }) } }];
      const said = call ? { tool_calls } : { content };
      const finish_reason = call ? "tool_calls" : "stop";
      if (body.stream) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: said, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason }] })}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: call ? "" : content, ...(call ? { tool_calls } : {}) }, finish_reason }] }));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}`, tell, close: () => (tell(), server.close()) })),
  );
}

export default {
  name: "outcome-hold",
  viewports: ["desktop"],
  app: false,
  async run(t) {
    const { page, api, base, ids } = t;
    const table = `${base}/api/campaigns/${ids.outcomeTable}`;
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
      await t.open(`/campaigns/${ids.outcomeTable}`);
      await tv.goto(`${base}/campaigns/${ids.outcomeTable}/table`);
      const tvBoard = tv.locator(".board-fill");
      await eventually(() => tvBoard.count(), { timeoutMs: 30_000, label: "the fight on the TV" });
      // A click anywhere, so the browser lets the page play sound.
      await page.mouse.click(5, 5);

      const over = page.getByText("The fight is over", { exact: false });
      const board = page.locator(".session-banner").filter({ hasText: /Round \d/ });
      const fighting = async (label) => {
        check((await over.count()) === 0, `no line says the fight is over ${label}`);
        check((await board.count()) > 0, `the round still shows ${label}`);
        check((await tvBoard.count()) === 1, `the TV still shows the fight ${label}`);
      };
      // The fight opens on the enemies' turns; the lead hands on the turn.
      await t.tap(page.getByRole("button", { name: "Hand on the turn" }).locator("visible=true").first());
      await eventually(() => board.count(), { label: "the round's banner" });

      check((await api.post(`${table}/actions`, { data: { content: "I shout at them to run.", kind: "do" } })).ok(), "the action is taken");
      await eventually(async () => (await (await api.get(table)).json()).encounter === null, { timeoutMs: 40_000, label: "the server ending the fight" });
      await page.waitForTimeout(3_000);
      await fighting("while the narrator writes");
      // The last blow falls on the player's own turn, so End turn is what
      // they press next: it waits for the reply like after any other move.
      const endTurn = page.locator(".board-endturn-key").locator("visible=true").first();
      check(await endTurn.isDisabled(), "End turn waits for the reply");
      await t.shot("writing");

      model.tell();
      await eventually(() => page.evaluate(() => window.odmPlayed.includes("start")), { timeoutMs: 40_000, label: "the passage being read" });
      await page.waitForTimeout(1_000);
      check(await page.evaluate(() => !window.odmPlayed.includes("end")), "the clip is still playing");
      const words = page.getByText("bolts between the trees", { exact: false });
      check((await words.count()) === 0, "the passage cannot be read ahead of the voice");
      await fighting("while the passage is read");
      // Written, but not told yet: the press must not give the ending away.
      if (await endTurn.isEnabled()) {
        await t.tap(endTurn);
        await page.getByText("The GM is setting the scene").first().waitFor({ timeout: 5_000 });
        await fighting("after End turn is pressed");
      }
      await t.shot("reading");

      await eventually(() => page.evaluate(() => window.odmPlayed.includes("end")), { timeoutMs: 40_000, label: "the passage read to its end" });
      await eventually(() => over.count(), { timeoutMs: 3_000, label: "the line saying the fight is over" });
      await eventually(() => words.count(), { timeoutMs: 3_000, label: "the passage in the transcript" });
      await eventually(async () => (await board.count()) === 0, { timeoutMs: 3_000, label: "the round's banner gone" });
      await eventually(async () => (await tvBoard.count()) === 0, { timeoutMs: 3_000, label: "the TV leaving the fight with it" });
      await t.shot("over");
    } finally {
      await tv.close();
      await api.patch(`${base}/api/admin/settings`, { data: { speech: previous } });
      await api.patch(`${table}/story-settings`, { data: { textProvider: "none" } }).catch(() => undefined);
      model.close();
    }
  },
};
