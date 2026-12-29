// With the party split up, the TV jumped to the second place the moment the
// scene cut there, while the voice was still reading what happened at the
// first, and the voice ran from one into the other without a word. The TV
// now turns with the voice (tv-place-logic.ts), and the narrator says the cut
// (scene-bridge-logic.ts). A stand-in voice reads with a clip of some seconds.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { check, eventually } from "../lib.mjs";

const COIN = path.resolve(import.meta.dirname, "../../../node_modules/@3d-dice/dice-box-threejs/public/sounds/dicehit/dicehit_coin1.mp3");

function voice() {
  const clip = Buffer.concat(Array(75).fill(fs.readFileSync(COIN)));
  const said = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      if (req.url !== "/v1/audio/speech") return res.writeHead(404).end();
      said.push(JSON.parse(Buffer.concat(chunks).toString("utf8")).input);
      res.writeHead(200, { "Content-Type": "audio/mpeg" });
      res.end(clip);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}`, said, close: () => server.close() })));
}

export default {
  name: "tv-follows-voice",
  viewports: ["desktop"],
  app: false,
  async run(t) {
    const { page, api, base, ids, viewport } = t;
    const id = ids.gone[viewport].id;
    const table = `${base}/api/campaigns/${id}`;
    const model = await voice();
    const before = await (await api.get(`${base}/api/admin/settings`)).json();
    const previous = { ttsProvider: before.speech?.ttsProvider ?? "", kokoroUrl: before.speech?.kokoroUrl ?? "" };
    const tv = await page.context().newPage();
    const post = async (route, data) => {
      const answer = await api.post(`${table}/${route}`, { data });
      check(answer.ok(), `${route}: ${answer.status()} ${answer.ok() ? "" : await answer.text()}`);
      return answer.json();
    };
    const move = (name, characterIds) => post("dm/invoke", { name: "move_party", args: { name, characterIds, visionClear: false } });
    try {
      check((await api.patch(`${base}/api/admin/settings`, { data: { speech: { ttsProvider: "kokoro", kokoroUrl: model.url } } })).ok(), "the stand-in voice is set");
      check((await api.patch(`${table}/settings`, { data: { ttsEnabled: true } })).ok(), "the table is read aloud");
      const { sheets } = await (await api.get(table)).json();
      const heroes = sheets.filter((sheet) => !sheet.isCompanion && !sheet.summon);
      const [kael] = heroes.filter((sheet) => sheet.name === "Kael Ashvale");
      await move("The Harbor", ["everyone"]);
      await move("The Old Mill", [kael.id]);

      await page.addInitScript(() => {
        window.odmPlayed = [];
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
          if (/generated-audio/.test(this.src)) window.odmPlayed.push(this.src);
          return play.call(this);
        };
      });
      await t.open(`/campaigns/${id}`);
      await tv.goto(`${base}/campaigns/${id}/table`);
      const place = async () => (await tv.locator("[data-tv-place] figcaption").textContent())?.trim();
      const started = () => page.evaluate(() => new Set(window.odmPlayed.map((src) => src.split("?")[0])).size);
      await eventually(async () => (await place()) === "The Old Mill", { timeoutMs: 60_000, label: "the TV at the mill" });
      await page.mouse.click(5, 5);

      await post("dm/narrate", { content: "The wheel hangs still, and Kael hears water below." });
      await eventually(async () => (await started()) === 1, { timeoutMs: 40_000, label: "the first passage being read" });
      await move("The Harbor", heroes.filter((sheet) => sheet !== kael).map((sheet) => sheet.id));
      await post("dm/narrate", { content: "Gulls wheel over the empty quay." });
      await tv.waitForTimeout(2_000);
      check((await started()) === 1, "the first passage is still being read");
      check((await place()) === "The Old Mill", `the TV stays with it: ${await place()}`);
      check((await tv.locator(`[data-tv-face="${kael.id}"]`).count()) === 1, "and with who is there");
      if (process.env.SHOTS) await tv.screenshot({ path: `${process.env.SHOTS}/ort-1.png` });

      await eventually(async () => (await started()) === 2, { timeoutMs: 40_000, label: "the second passage being read" });
      await eventually(async () => (await place()) === "The Harbor", { timeoutMs: 3_000, label: "the TV turning with the voice" });
      await eventually(async () => (await tv.locator(`[data-tv-face="${kael.id}"]`).count()) === 0, { timeoutMs: 5_000, label: "Kael gone with his place" });
      await tv.waitForTimeout(1_800);
      if (process.env.SHOTS) await tv.screenshot({ path: `${process.env.SHOTS}/ort-2.png` });
      check(model.said.some((text) => /^Meanwhile, at The Harbor: .+\. Gulls wheel/.test(text)), `the narrator says the cut: ${JSON.stringify(model.said)}`);

      // The screen that reads closes in the middle of a passage: the TV goes on.
      await move("The Old Mill", [kael.id]);
      await post("dm/narrate", { content: "Kael climbs down to the race." });
      await eventually(async () => (await started()) === 3, { timeoutMs: 40_000, label: "the third passage being read" });
      await move("The Harbor", heroes.filter((sheet) => sheet !== kael).map((sheet) => sheet.id));
      // Long enough to have said where the voice is.
      await tv.waitForTimeout(2_500);
      await page.goto("about:blank");
      check((await place()) === "The Old Mill", "the TV is still at the mill");
      await eventually(async () => (await place()) === "The Harbor", { timeoutMs: 20_000, label: "the TV going on without the voice" });
    } finally {
      await tv.close();
      await api.patch(`${base}/api/admin/settings`, { data: { speech: previous } });
      model.close();
    }
  },
};
