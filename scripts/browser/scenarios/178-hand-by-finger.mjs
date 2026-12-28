// The Hand under a finger. A touchscreen has no hover, so the card's details
// never opened for it: on a tablet the cards overlapped and the neighbour was
// hit, and a press put a small bar in the cards' place that did not say the
// card was only raised. A finger now gets the cards side by side, and a tap
// holds the card up large with its words, its targets and one button that
// plays it. A laptop whose screen also takes touch keeps the fan and the bar.
import { check, eventually, unfoldHand } from "../lib.mjs";

export default {
  name: "hand-by-finger",
  viewports: ["phone"],
  async run(t) {
    const { page, root, ids } = t;
    const table = ids.noticeTables.finger;
    const sizes = [
      ["phone", { width: 412, height: 892 }],
      ["tablet", { width: 820, height: 1180 }],
      ["tablet-side", { width: 1180, height: 820 }],
    ];
    for (const [name, size] of sizes) {
      await page.setViewportSize(size);
      await t.open(`/campaigns/${table.id}`);
      const tab = page.locator(`${root}nav.cine-bottombar`).getByRole("button", { name: "Table", exact: true }).locator("visible=true");
      if (await tab.count()) await tab.first().tap();
      await unfoldHand(t);
      const hand = page.locator(`${root}section[aria-label="Your hand"]`).locator("visible=true").first();
      await eventually(() => hand.isVisible(), { timeoutMs: 30_000, label: `${name}: the Hand` });
      const cards = hand.locator('.hand-fan .hand-card[data-type="attack"]:not([aria-disabled="true"])');
      await eventually(() => cards.count(), { timeoutMs: 15_000, label: `${name}: an attack card to play` });
      await page.waitForTimeout(900);
      await t.shot(`finger-${name}-cards`);

      const gaps = await hand.locator(".hand-fan .hand-slot").evaluateAll((slots) =>
        slots.slice(1).map((slot, index) => {
          const before = slots[index].querySelector("button").getBoundingClientRect();
          return Math.round(slot.querySelector("button").getBoundingClientRect().left - before.right);
        }),
      );
      check(gaps.length > 0 && gaps.every((gap) => gap >= 8), `${name}: the cards lie apart (${gaps})`);

      const card = cards.first();
      await card.tap({ position: { x: 24, y: 24 } });
      const sheet = page.locator(".hand-card-sheet");
      await eventually(() => sheet.isVisible(), { label: `${name}: the large card` });
      check((await hand.locator(".hand-aim").count()) === 0, `${name}: no second bar under the large card`);
      const play = sheet.locator(".hand-aim-send button").last();
      check(await play.isDisabled(), `${name}: nothing is played before a target is picked`);
      await sheet.getByRole("group", { name: "Targets" }).getByRole("button").first().tap();
      await eventually(() => play.isEnabled(), { label: `${name}: the card ready` });
      check(/^\s*Play card\s*$/i.test(await play.innerText()), `${name}: the button says what it does (${await play.innerText()})`);
      await page.waitForTimeout(400);
      await t.shot(`finger-${name}-large`);
      const box = await play.boundingBox();
      check(box.height >= 44 && box.y >= 0 && box.y + box.height <= size.height, `${name}: the button is a finger's size and on the screen (${JSON.stringify(box)})`);
      check(await play.evaluate((node) => {
        const at = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2));
      }), `${name}: nothing lies over the button`);

      await sheet.getByRole("button", { name: "Back", exact: true }).tap();
      await eventually(async () => !(await sheet.count()), { label: `${name}: Back puts the card away` });
      check(await card.isVisible(), `${name}: the cards are still there`);
    }

    // Out of reach: the reason is said on the large card, which covers the
    // Hand's own notice, and the card stays up to be aimed elsewhere.
    const hand = page.locator(`${root}section[aria-label="Your hand"]`).locator("visible=true").first();
    const sheet = page.locator(".hand-card-sheet");
    const play = sheet.locator(".hand-aim-send button").last();
    const press = async () => {
      const sent = page.waitForResponse((response) => response.url().endsWith("/actions") && response.request().method() === "POST");
      await play.tap();
      return sent;
    };
    await hand.locator('.hand-fan .hand-card[aria-label^="Longsword,"]').first().tap({ position: { x: 24, y: 24 } });
    await sheet.getByRole("group", { name: "Targets" }).getByRole("button").first().tap();
    const far = await press();
    check(far.status() === 409, `a goblin across the map is out of a sword's reach (${far.status()})`);
    await eventually(() => sheet.getByText(/out of melee reach/).isVisible(), { label: "the refusal on the large card" });
    await t.shot("finger-refused");
    await sheet.getByRole("button", { name: "Back", exact: true }).tap();
    await eventually(async () => !(await sheet.count()), { label: "the sword put away" });

    // Played for real: the card is taken and the large one goes.
    await hand.locator('.hand-fan .hand-card[aria-label^="Second Wind,"]').first().tap({ position: { x: 24, y: 24 } });
    await eventually(() => play.isEnabled(), { label: "Second Wind ready, with nobody to aim at" });
    const answer = await press();
    check(answer.ok(), `the card was taken (${answer.status()} ${(await answer.text()).slice(0, 200)})`);
    await eventually(async () => !(await sheet.count()), { label: "the large card gone once played" });

    // One that cannot be played now still opens, to be read.
    const spent = hand.locator('.hand-fan .hand-card[aria-disabled="true"]').first();
    await eventually(() => spent.count(), { timeoutMs: 15_000, label: "a card held after the play" });
    await eventually(async () => !(await hand.locator('[data-played="true"]').count()), { label: "the played card back from its flight" });
    await page.waitForTimeout(400);
    check((await page.getByRole("tooltip").count()) === 0, "no tooltip lies over the board once the card is played");
    // Held cards are aria-disabled, which Playwright waits out; a finger does not.
    await spent.tap({ position: { x: 24, y: 24 }, force: true });
    await eventually(() => sheet.isVisible(), { label: "the held card, large" });
    check((await sheet.getByRole("button", { name: "Play card" }).count()) === 0, "a held card offers no Play");
    await t.shot("finger-held");
  },
};
