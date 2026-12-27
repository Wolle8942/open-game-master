// The Market read in German: the shelf is stored under the pack's English
// names, and shows, and reads out, their German ones with German coin.
import { check, eventually } from "../lib.mjs";

const scenario = {
  name: "shop-german",
  viewports: ["desktop", "phone"],
  app: false,
  async run(t) {
    const { page, root, ids, base } = t;
    await page.context().addCookies([{ name: "odm_locale", value: "de", url: base }]);
    await page.addInitScript(() => window.localStorage.setItem("odm.locale", "de"));
    await t.open(`/campaigns/${ids.marketTableId}`);
    const browse = page.locator(`${root}.session-sysline`).filter({ hasText: ids.marketShop }).locator("visible=true").first().getByRole("button");
    await eventually(() => browse.count(), { timeoutMs: 30_000, label: "the shop's line in the chat" });
    await t.tap(browse.first());
    const shop = page.locator(`${root}[data-shop-id][data-spotlight]`).locator("visible=true");
    await eventually(() => shop.count(), { timeoutMs: 30_000, label: "the Market on the shop" });
    await eventually(() => shop.first().locator("li").count(), { label: "the forge's shelf" });
    const said = (await shop.first().textContent()) ?? "";
    check(/Dolch|Schwert|Axt|axt|schwert|hemd|panzer|Schild/.test(said), `the shelf reads in German: ${said.slice(0, 300)}`);
    check(!/Dagger|sword|axe|Shield|mail\b/i.test(said), `no English name is left: ${said.slice(0, 600)}`);
    await t.shot("market");
  },
};

export default scenario;
