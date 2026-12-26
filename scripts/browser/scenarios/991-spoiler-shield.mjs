// The spoiler shield (src/lib/dm/viewer.ts shieldCaps): whoever steers a
// table the AI narrates raises it with one switch, in the header or a
// phone's table menu. The World tab goes, the places the party has not
// reached leave the map here and on the TV, and it only comes down after a
// question whose first answer is to stay protected.
import { axeViolations, check, eventually, untilStill } from "../lib.mjs";

const visible = (locator) => locator.locator("visible=true");

async function press(t) {
  const { page, root, viewport } = t;
  if (viewport === "phone") {
    await t.tap(visible(page.locator(`${root}[data-tour="header-menu"]`)).first());
    const row = page.locator("[data-spoiler-shield-row]");
    await eventually(() => visible(row).count(), { label: "Spoiler protection in the table menu" });
    await untilStill(page);
    const box = await visible(row).first().boundingBox();
    check(box && box.height >= 40, "a finger-sized row on a phone");
    await page.screenshot({ path: t.shotPath("menu") });
    await t.tap(visible(row).first());
  } else {
    const control = visible(page.locator(`${root}[data-spoiler-shield]`)).first();
    await eventually(() => control.count(), { timeoutMs: 30_000, label: "the switch in the header" });
    check(/Spoiler protection/.test((await control.textContent()) ?? ""), "the switch says what it is in words");
    await t.tap(control);
  }
}

export default {
  name: "spoiler-shield",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, root, ids, viewport, api, base } = t;
    const id = ids.prepReturn[viewport];
    const snapshot = async () => (await api.get(`${base}/api/campaigns/${id}`)).json();
    const world = visible(page.locator(`${root}[data-tour="tab-world"]`));
    await t.open(`/campaigns/${id}`);
    await eventually(() => visible(page.locator(`${root}textarea`)).count(), { timeoutMs: 30_000, label: "the table" });
    if (viewport === "desktop") check((await world.count()) > 0, "the World tab is there to begin with");

    await press(t);
    await eventually(async () => (await snapshot()).caps.spoilerShield === "on", { label: "the shield is up" });
    if (viewport === "desktop") {
      await eventually(async () => (await world.count()) === 0, { label: "the World tab goes" });
      check((await page.locator(`${root}[data-spoiler-shield]`).first().getAttribute("aria-checked")) === "true", "the switch reads as on");
      check((await visible(page.locator(`${root}[data-campaign-prep]`)).count()) === 0, "Campaign prep goes with it");
    }
    await untilStill(page);
    await page.screenshot({ path: t.shotPath("on") });
    // The console and its TV button are gone behind the shield: the TV opens
    // from the header, or a phone's table menu.
    if (viewport === "phone") {
      await t.tap(visible(page.locator(`${root}[data-tour="header-menu"]`)).first());
      await eventually(() => visible(page.locator("[data-open-tv-row]")).count(), { label: "TV view in the table menu" });
      await untilStill(page);
      await page.screenshot({ path: t.shotPath("menu-tv") });
    }
    if (!t.app) {
      const opened = page.context().waitForEvent("page");
      await t.tap(visible(page.locator(viewport === "phone" ? "[data-open-tv-row]" : `${root}[data-open-tv]`)).first());
      const tv = await opened;
      await tv.waitForURL(`**/campaigns/${id}/table`);
      // The place they are at, large, with no list of places under it.
      await eventually(() => tv.locator("main").count(), { timeoutMs: 30_000, label: "the TV" });
      check((await tv.getByText("Charted areas").count()) === 0, "the TV lists no places");
      await tv.close();
    } else if (viewport === "phone") {
      await page.keyboard.press("Escape");
    }
    await untilStill(page);
    const faults = await axeViolations(page, `${root}header`);
    check(faults.length === 0, `the header reads clean: ${JSON.stringify(faults).slice(0, 400)}`);

    // Enter on the question keeps the shield up.
    await press(t);
    const stay = visible(page.getByRole("button", { name: "Stay protected" }));
    await eventually(() => stay.count(), { label: "the question" });
    await eventually(() => stay.first().evaluate((button) => button === document.activeElement), { label: "the focus on the safe answer" });
    await untilStill(page);
    await page.screenshot({ path: t.shotPath("question") });
    await page.keyboard.press("Enter");
    await eventually(async () => (await stay.count()) === 0, { label: "the question closes" });
    check((await snapshot()).caps.spoilerShield === "on", "still protected");

    await press(t);
    await t.tap(visible(page.getByRole("button", { name: "Show spoilers" })).first());
    const notice = visible(page.locator(`${root}[data-spoilers-shown]`));
    await eventually(() => notice.count(), { label: "the notice that spoilers are showing" });
    if (viewport === "desktop") await eventually(() => world.count(), { label: "the World tab is back" });
    await untilStill(page);
    await page.screenshot({ path: t.shotPath("lifted") });
    await t.tap(notice.getByRole("button", { name: "Protect me again" }).first());
    await eventually(async () => (await notice.count()) === 0, { label: "the notice goes" });
    check((await snapshot()).caps.spoilerShield === "on", "protected again");
  },
};
