// A shop's shelf is stored under the pack's English names, which the counter
// trades by, and was shown that way too while the pack beside it was read in
// German. What the Market draws goes through the pack's own label.
import assert from "node:assert/strict";
import fs from "node:fs";
import { suite } from "./lib/enforce-harness.mjs";
import { openWorld } from "./lib/enforce-world.mjs";

const { test, finish } = suite("test-shop-shelf-german");
await openWorld({});
await import("../src/lib/i18n/de-catalog.ts");
const { stockPool } = await import("../src/lib/dm/shop-tools.ts");
const { SHOP_KINDS } = await import("../src/lib/dm/shop-logic.ts");
const { carriedItemLabel } = await import("../src/lib/content/item-labels.ts");

// The curiosities of other publishers keep their English names.
const KINDS = SHOP_KINDS.filter((kind) => kind !== "curiosities");
// The same word in both languages.
const SAME = new Set(["Emblem", "Hammer", "Horn", "Pike", "Rapier", "Sack", "Totem"]);

await test("everything a shop stocks has a German name", () => {
  for (const kind of KINDS) {
    const english = stockPool(kind).map((item) => item.name).filter((name) => !SAME.has(name) && carriedItemLabel({ name }, "de") === name);
    assert.deepEqual(english, [], `${kind} still shows English names`);
  }
});

await test("a line its author named keeps that name", () => {
  assert.equal(carriedItemLabel({ name: "Brenns Glutfackel", srdName: "Torch" }, "de"), "Brenns Glutfackel");
  assert.equal(carriedItemLabel({ name: "Torch" }, "en"), "Torch");
});

await test("the Market draws no stored name as it is", () => {
  const market = fs.readFileSync(new URL("../src/app/campaigns/[campaignId]/MarketPanel.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(market, />\{line\.itemName\}<|\{item\.name\}\s*\{item\.qty/);
  assert.match(market, /counter\(shop, "buy", line\.itemName\)/, "the counter still trades by the stored name");
});

finish();
