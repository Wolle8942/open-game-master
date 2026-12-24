// The switches for people in a table's pictures (StorySettings mapPeople and
// npcPortraits, src/lib/dm/map-people.ts and known-portraits.ts) sit with the
// picture settings: off to begin with, kept when pressed, and gone with the
// pictures.
import { check, eventually, openPanelTab, seeAllTours, signIn, untilStill } from "../lib.mjs";

const SWITCHES = [
  ["mapPeople", "People on place maps"],
  ["npcPortraits", "Paint NPC portraits automatically"],
];

export default {
  name: "people-pictures",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, ids, viewport, base } = t;
    const table = ids.masked[viewport];
    const campaign = `${base}/api/campaigns/${table.id}`;
    const phone = viewport === "phone";
    const storyteller = await page.context().browser().newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 } });
    await signIn(storyteller, base, ids.player, ids.password);
    await seeAllTours(storyteller.request, base);
    const gm = storyteller.request;
    const settings = async () => (await (await gm.get(`${campaign}/story-settings`)).json()).settings;
    const save = async (update, what) => check((await gm.patch(`${campaign}/story-settings`, { data: update })).ok(), `${what} saved`);
    const before = await settings();
    try {
      await save({ imageGenerationEnabled: true }, "pictures on");
      const desk = await storyteller.newPage();
      await desk.goto(`${base}/campaigns/${table.id}`, { waitUntil: "networkidle", timeout: 120_000 });
      await openPanelTab({ ...t, page: desk, app: false, root: "", tap: (locator) => locator.click() }, "settings");
      const panel = desk.locator("#ss-ai").locator("visible=true").first();
      for (const [field, name] of SWITCHES) {
        const toggle = panel.getByRole("button", { name });
        await eventually(() => toggle.count(), { timeoutMs: 30_000, label: `the switch "${name}"` });
        await toggle.scrollIntoViewIfNeeded();
        check((await toggle.getAttribute("aria-pressed")) === "false", `${name}: off to begin with`);
        // Before the press: a pressed button springs, and for a few frames it is
        // drawn a fraction of a pixel smaller than it is.
        if (phone) {
          await untilStill(desk);
          const target = await toggle.boundingBox();
          check(target && target.height >= 40, `${name}: a finger-sized target on a phone: ${JSON.stringify(target)}`);
        }
        await toggle.click();
        await eventually(async () => (await settings())[field] === true, { label: `${name}: kept` });
        await eventually(async () => (await toggle.getAttribute("aria-pressed")) === "true", { label: `${name}: reads as on` });
      }
      await untilStill(desk);
      await desk.screenshot({ path: t.shotPath("switches-on") });
      await save({ imageGenerationEnabled: false }, "pictures off");
      for (const [, name] of SWITCHES) {
        await eventually(async () => (await panel.getByRole("button", { name }).count()) === 0, { label: `${name}: gone with the pictures` });
      }
    } finally {
      await gm
        .patch(`${campaign}/story-settings`, { data: { imageGenerationEnabled: before.imageGenerationEnabled, mapPeople: false, npcPortraits: false } })
        .catch(() => {});
      await storyteller.close();
    }
  },
};
