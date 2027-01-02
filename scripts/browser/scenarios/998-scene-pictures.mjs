// The story's pictures on the TV (tv-scene-logic.ts): the newest one told of
// the place stands where the map did, a new one comes up over it, and a place
// with none shows its map. On a phone "Paint this moment" asks for one under
// the newest passage, and the settings say how often they come by themselves.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { check, eventually, openPanelTab, standInNarrator, untilStill } from "../lib.mjs";

// Pictures to hang: the repository's own, or a folder of wide ones.
const PICTURES = process.env.SCENE_PICTURES?.split(",") ?? ["docs/hero.png", "docs/banner.png"].map((file) => path.resolve(import.meta.dirname, "../../..", file));
const mime = (file) => (/\.png$/.test(file) ? "image/png" : "image/jpeg");

function painter() {
  const asked = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      asked.push(Buffer.concat(chunks).toString("latin1"));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ b64_json: fs.readFileSync(PICTURES[1]).toString("base64") }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${server.address().port}/v1`, asked, close: () => server.close() })));
}

export default {
  name: "scene-pictures",
  viewports: ["desktop", "phone"],
  app: false,
  async run(t) {
    const { page, api, base, ids, viewport } = t;
    const id = ids.gone[viewport].id;
    const table = `${base}/api/campaigns/${id}`;
    const reader = await standInNarrator({ passage: JSON.stringify({ change: "big", picture: "A lantern swings over a wet quay." }) });
    const paint = await painter();
    const tv = await page.context().newPage();
    const settingsBefore = (await (await api.get(`${table}/story-settings`)).json()).settings;
    const call = async (method, route, data) => {
      const answer = await api[method](route.startsWith("http") ? route : `${table}/${route}`, { data });
      check(answer.ok(), `${route}: ${answer.status()} ${answer.ok() ? "" : await answer.text()}`);
      return answer.json();
    };
    const narrate = async (content) => {
      await call("post", "dm/narrate", { content });
      const { messages } = await (await api.get(table)).json();
      return messages.findLast((message) => message.authorType === "dm" && message.content.includes(content)).id;
    };
    const hang = async (messageId, file) => {
      const { url } = await call("post", `${base}/api/upload`, { dataUrl: `data:${mime(file)};base64,${fs.readFileSync(file).toString("base64")}`, name: path.basename(file), type: mime(file) });
      await call("post", `dm/messages/${messageId}/image`, { url });
      return url;
    };
    try {
      await call("patch", `${base}/api/admin/settings`, { images: { defaultBackend: "openai", openaiBaseUrl: paint.url, openaiApiKey: "sk-not-real", openaiModel: "painter" } });
      await call("patch", "story-settings", { imageGenerationEnabled: true, autoImages: true, scenePace: "normal", imageBackend: "openai", textProvider: "custom", customBaseUrl: reader.url, customModel: "stand-in" });
      await call("post", "dm/invoke", { name: "move_party", args: { name: "The Harbor", characterIds: ["everyone"], visionClear: false } });
      await tv.setViewportSize({ width: 1920, height: 1080 });
      await tv.goto(`${base}/campaigns/${id}/table`, { timeout: 120_000 });
      const shown = () => tv.locator("[data-tv-scene]").evaluateAll((all) => all.map((img) => img.getAttribute("src")));
      await eventually(async () => (await tv.locator("[data-tv-place] figcaption").textContent())?.trim() === "The Harbor", { timeoutMs: 60_000, label: "the TV at the harbor" });

      const first = await hang(await narrate("Gulls wheel over the empty quay."), PICTURES[0]);
      await eventually(async () => (await shown()).at(-1) === first, { label: "the first picture on the TV" });
      check((await tv.locator('[data-tv-place] img[alt^="Map of"]').count()) === 0, "in place of the map");
      await tv.waitForTimeout(2_000);
      await tv.screenshot({ path: t.shotPath("tv-first") });

      await t.open(`/campaigns/${id}`);
      await narrate("A lantern swings in the dark, and somebody is standing under it.");
      const ask = page.getByRole("button", { name: "Paint this moment" }).locator("visible=true").last();
      await eventually(() => ask.count(), { timeoutMs: 30_000, label: "the button under the newest passage" });
      check((await page.getByRole("button", { name: "Paint this moment" }).locator("visible=true").count()) === 1, "and under no other");
      await untilStill(page);
      await page.screenshot({ path: t.shotPath("button") });
      await ask.click();
      await eventually(() => paint.asked.length === 1, { timeoutMs: 30_000, label: "the painter asked" });
      check(/A lantern swings over a wet quay/.test(paint.asked[0]), "for what the reader saw");
      await eventually(async () => (await shown()).length === 2 && (await shown()).at(-1) !== first, { timeoutMs: 30_000, label: "the new picture over the first" });
      await tv.waitForTimeout(700);
      await tv.screenshot({ path: t.shotPath("tv-fading") });
      await tv.waitForTimeout(2_000);
      await tv.screenshot({ path: t.shotPath("tv-second") });

      await openPanelTab(t, "settings");
      const pace = page.locator("#ss-ai").locator("visible=true").first().getByRole("combobox", { name: "Scene pictures" }).or(page.locator("#ss-ai").getByRole("button", { name: /Scene pictures/ })).first();
      await eventually(() => pace.count(), { timeoutMs: 30_000, label: "how often" });
      await pace.scrollIntoViewIfNeeded();
      await untilStill(page);
      await page.screenshot({ path: t.shotPath("pace") });
    } finally {
      await tv.close();
      await api.patch(`${table}/story-settings`, { data: { imageGenerationEnabled: settingsBefore.imageGenerationEnabled, autoImages: settingsBefore.autoImages, imageBackend: settingsBefore.imageBackend, textProvider: settingsBefore.textProvider, customBaseUrl: settingsBefore.customBaseUrl, customModel: settingsBefore.customModel } });
      await api.patch(`${base}/api/admin/settings`, { data: { images: { defaultBackend: "", openaiBaseUrl: "", openaiApiKey: "", openaiModel: "" } } });
      reader.close();
      paint.close();
    }
  },
};
