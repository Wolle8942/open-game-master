// The level-up read in German: the class, and every spell offered, from the
// pack's other books too, by their German names. The level is not taken.
import { check, eventually, openPanelTab, untilStill } from "../lib.mjs";

const scenario = {
  name: "level-up-german",
  viewports: ["desktop", "phone"],
  app: false,
  async run(t) {
    const { page, root, ids, base, viewport } = t;
    await page.context().addCookies([{ name: "odm_locale", value: "de", url: base }]);
    await page.addInitScript(() => window.localStorage.setItem("odm.locale", "de"));
    await t.open(`/campaigns/${ids.secretsTableId}`);
    if (viewport === "phone") await openPanelTab(t, "party").catch(() => {});
    const dialog = page.locator('[role="dialog"]').last();
    const group = page.locator("[data-any-list-group]").locator("visible=true").first();
    let walked = "";
    await eventually(
      async () => {
        if (await group.count()) return true;
        const next = dialog.locator("button").filter({ hasText: /^\s*Weiter\s*$/ }).locator("visible=true");
        if (await next.count()) {
          walked += (await dialog.textContent()) ?? "";
          await t.tap(next.first()).catch(() => {});
          return false;
        }
        const button = page.locator(`${root}button`).filter({ hasText: /Stufe 10/ }).locator("visible=true");
        if (await button.count()) await t.tap(button.first()).catch(() => {});
        return false;
      },
      { timeoutMs: 60_000, label: "the spell step" },
    );
    await untilStill(page);
    check(!/\bBard\b/.test(walked), "the class reads in German");
    const find = group.locator("input").first();
    for (const [typed, stored, shown] of [["Strahl der", "Ray of Sickness", "Strahl der Übelkeit"], ["Feuerball", "Fireball", "Feuerball"]]) {
      await find.fill(typed);
      const tile = group.locator(`li[data-spell="${stored}"]`).first();
      await eventually(async () => (await tile.count()) > 0, { label: `${stored} found by its German name` });
      check(((await tile.textContent()) ?? "").includes(shown), `${stored} reads ${shown}`);
      await t.shot(stored === "Fireball" ? "book" : "pack");
    }
  },
};

export default scenario;
