// "Official content only", the filter in the pickers (src/components/
// OfficialFilter.tsx): a ranger levelling at the table ticks it over the
// spells, other publishers' spells go and the core ones stay; the subclass
// list then opens filtered too, with the Drakewarden still there; unticked,
// every book is back. A finger's height on a phone, legible in both themes.
// The level itself is never taken.
//
// Needs the content pack, the only place other publishers' books come from:
// without it the filter is not drawn, and that is what is checked.
import { axeViolations, check, eventually, openPanelTab, untilStill } from "../lib.mjs";

export default {
  name: "official-only",
  viewports: ["desktop", "phone"],
  app: false,
  async run(t) {
    const { page, root, ids, api, base, viewport } = t;
    const pack = (await (await api.get(`${base}/api/content/spells?limit=1`)).json()).packInstalled;
    const filter = () => page.locator(`${root}[data-official-filter]`).locator("visible=true").first();

    // The level-up dialog's spells.
    await t.open(`/campaigns/${ids.secretsTableId}`);
    if (viewport === "phone") await openPanelTab(t, "party").catch(() => {});
    const dialog = page.locator('[role="dialog"]').last();
    const group = page.locator("[data-any-list-group]").locator("visible=true").first();
    await eventually(
      async () => {
        if (await group.count()) return true;
        const next = dialog.locator("button").filter({ hasText: /^\s*(Next|Continue)\s*$/ }).locator("visible=true");
        if (await next.count()) {
          await t.tap(next.first()).catch(() => {});
          return false;
        }
        const button = page.locator(`${root}button`).filter({ hasText: /Level up to 10/i }).locator("visible=true");
        if (await button.count()) await t.tap(button.first()).catch(() => {});
        return false;
      },
      { timeoutMs: 60_000, label: "the spell step" },
    );
    await untilStill(page);
    const box = group.locator("[data-official-filter]");
    if (!pack) {
      check((await box.count()) === 0, "a server with no other publisher's book shows the filter");
      return;
    }
    const names = () => group.locator("li[data-spell]").evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("data-spell")));
    await eventually(() => box.count(), { timeoutMs: 30_000, label: "the filter over the spells" });
    const every = await names();
    check(!(await box.locator("input").isChecked()), "the filter starts off");
    await box.scrollIntoViewIfNeeded();
    await t.shot("spells-every-book");
    await t.tap(box);
    await eventually(async () => (await names()).length < every.length, { label: "fewer spells" });
    const official = await names();
    check(official.length > 0 && official.every((name) => every.includes(name)), `the filter only takes away: ${official.join(", ")}`);
    if (viewport === "phone") {
      const height = await box.evaluate((node) => node.getBoundingClientRect().height);
      check(height >= 39.5, `the filter is one a finger can reach (${height}px)`);
    }
    await untilStill(page);
    await t.shot("spells-official");
    const theme = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
    for (const mode of [theme, "light"]) {
      await page.evaluate((next) => (document.documentElement.dataset.theme = next), mode);
      await untilStill(page);
      const wrong = await axeViolations(page, "[data-any-list-group] [data-official-filter]");
      check(wrong.length === 0, `${mode || "night"}: ${JSON.stringify(wrong)}`);
    }
    await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme);

    // The builder: the choice made over the spells holds for the subclasses.
    const active = `${root}section[data-active]`;
    await t.open(`/campaigns/${ids.multiclassTableId}/character`);
    const chooser = page.locator(`${root}[data-hero-chooser]`).locator("visible=true").first();
    await eventually(() => chooser.count(), { timeoutMs: 30_000, label: "the hero chooser" });
    await t.tap(chooser.locator('[data-chooser-section="build"]'));
    const ranger = page.locator(`${active} .creator-card[aria-label^="Ranger"]`).locator("visible=true").first();
    await ranger.waitFor({ state: "visible", timeout: 30_000 });
    await t.tap(ranger);
    const picker = page.locator(`${active} [data-builder-target="subclass"] button[aria-haspopup="listbox"]`).locator("visible=true").first();
    await picker.waitFor({ state: "visible", timeout: 15_000 });
    const subclasses = async () => {
      await t.tap(picker);
      const options = page.locator(`${active} [role="option"]`).locator("visible=true");
      await eventually(async () => (await options.count()) > 5, { timeoutMs: 15_000, label: "the subclasses" });
      return (await options.allInnerTexts()).join(" | ");
    };
    const narrowed = await subclasses();
    check(/Drakewarden/.test(narrowed) && /Hunter/.test(narrowed), `the ranger's own subclasses stay: ${narrowed}`);
    check(!/Haunted Warden|Beast Trainer/.test(narrowed), `another publisher's subclass is still offered: ${narrowed}`);
    await page.locator(`${active} [role="option"]`).filter({ hasText: "Drakewarden" }).first().scrollIntoViewIfNeeded();
    await t.shot("subclasses-official");
    await page.keyboard.press("Escape");
    const subclassFilter = page.locator(`${active} [data-builder-target="subclass"] [data-official-filter]`).locator("visible=true").first();
    check(await subclassFilter.locator("input").isChecked(), "the filter set over the spells is set here too");
    await t.tap(subclassFilter);
    const back = await subclasses();
    check(/Haunted Warden/.test(back), `unticked, every book is back: ${back}`);
    check((await filter().count()) === 1, "the filter stays in reach");
  },
};
