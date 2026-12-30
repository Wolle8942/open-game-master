// The faces outside the story log open at full size too: a person's in their
// codex entry, a hero's on the party card and on the sheet, and a figure's on
// its board plate held open. Closing the picture leaves what was under it
// open, and the party card's name still opens the sheet.
import { check, eventually, openPanelTab, untilStill } from "../lib.mjs";

const visible = (locator) => locator.locator("visible=true");

export default {
  name: "face-portrait-places",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, root, ids, viewport } = t;
    const large = page.locator("[data-lightbox]");
    const face = (name, scope = page) => visible(scope.locator(`[data-face-portrait][aria-label="Enlarge the portrait of ${name}"]`)).first();
    const opened = async (name) => {
      await eventually(() => large.count(), { label: `${name}'s portrait opens` });
      const picture = large.locator("img").first();
      await eventually(() => picture.evaluate((image) => image.complete && image.naturalWidth > 0), { label: "the picture loads" });
      check(((await large.locator("p").first().textContent()) ?? "") === name, `it carries the name ${name}`);
      check(!/[?&]w=/.test((await picture.getAttribute("src")) ?? ""), "the original, not a smaller copy");
      await untilStill(page);
    };
    const beside = async () => {
      await page.mouse.click(12, (page.viewportSize()?.height ?? 800) - 12);
      await eventually(async () => (await large.count()) === 0, { label: "the portrait closes" });
    };

    // This server paints nothing; said to have a painter, it offers the
    // button for a new face.
    await page.route("**/api/capabilities", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, images: { ...body.images, configured: true } } });
    });
    await t.open(`/campaigns/${ids.facePortraitTables[viewport]}`);

    // The codex entry.
    await openPanelTab(t, "story");
    const pill = visible(page.locator(`${root}[data-pill-group] button`, { hasText: /^\s*Codex\s*$/ })).first();
    await eventually(() => pill.count(), { timeoutMs: 30_000, label: "the Codex section" });
    await t.tap(pill);
    const row = visible(page.locator("[data-codex-row]", { hasText: "Marla Venn" })).first();
    await eventually(() => row.count(), { timeoutMs: 30_000, label: "Marla in the codex" });
    await t.tap(row);
    const entry = page.getByRole("dialog").filter({ hasText: "Marla Venn" }).first();
    await eventually(() => face("Marla Venn", entry).count(), { label: "her face in the entry" });
    await untilStill(page);
    await t.shot("codex");
    await t.tap(face("Marla Venn", entry));
    await opened("Marla Venn");
    check((await large.getByTestId("repaint-face").count()) === 1, "her face can be painted again from here");
    await t.shot("codex-large");
    await beside();
    check(await entry.isVisible(), "the entry stays open under it");
    if (viewport === "phone") {
      const cdp = await page.context().newCDPSession(page);
      const at = await face("Marla Venn", entry).boundingBox();
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x + at.width / 2, y: at.y + at.height / 2 }] });
      await opened("Marla Venn");
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(400);
      check((await large.count()) === 1, "still open once the finger lifts");
      await page.keyboard.press("Escape");
      await eventually(async () => (await large.count()) === 0, { label: "Escape closes the portrait" });
      check(await entry.isVisible(), "and only the portrait");
    }
    await page.keyboard.press("Escape");
    await eventually(async () => (await page.getByRole("dialog").count()) === 0, { label: "the entry closes" });

    // The party card, then the sheet its name opens.
    await openPanelTab(t, "party");
    const card = visible(page.locator(`${root}.party-card`, { hasText: "Corra Venn" })).first();
    await eventually(() => card.count(), { timeoutMs: 30_000, label: "Corra's card" });
    await untilStill(page);
    await t.shot("party");
    await t.tap(face("Corra Venn", card));
    await opened("Corra Venn");
    await beside();
    check((await page.locator(".sheet-dialog").count()) === 0, "the face opens no sheet");
    await t.tap(card.locator(".party-card-heading"));
    const sheet = page.locator(".sheet-dialog");
    await eventually(() => face("Corra Venn", sheet).count(), { label: "her sheet" });
    await untilStill(page);
    await t.shot("sheet");
    await t.tap(face("Corra Venn", sheet));
    await opened("Corra Venn");
    await beside();
    check(await sheet.isVisible(), "the sheet stays open under it");

    // A figure's plate, held open.
    const { id, ogre } = ids.pileup[viewport];
    await t.open(`/campaigns/${id}`);
    await openPanelTab(t, "battle");
    const board = visible(page.locator(`${root}.board-panel`)).first();
    const figure = board.locator(".board-view").first().getByRole("img", { name: new RegExp(`^${ogre.name}`) }).first();
    await eventually(() => figure.isVisible(), { timeoutMs: 30_000, label: `${ogre.name} on the board` });
    await untilStill(page);
    await t.tap(figure);
    const details = page.locator(`${root}[role="menu"][aria-label="Actions for ${ogre.name}"] [role="menuitem"][aria-label="Details"]`).first();
    await eventually(() => details.isVisible(), { label: "the dial's Details" });
    await untilStill(page);
    await t.tap(details);
    const plate = page.locator('.board-plate[data-pinned="true"]');
    await eventually(() => plate.isVisible(), { label: "the plate held open" });
    await untilStill(page);
    await t.shot("plate");
    await t.tap(plate.locator("[data-face-portrait]").first());
    await eventually(() => large.count(), { label: "the figure's painting opens" });
    await untilStill(page);
    check(!(await plate.isVisible()), "the plate does not cover the painting");
    await t.shot("plate-large");
    await beside();
    check(await plate.isVisible(), "the plate is still held open");
    await t.tap(plate.locator("[data-face-portrait]").first());
    await eventually(() => large.count(), { label: "the painting again" });
    await page.keyboard.press("Escape");
    await eventually(async () => (await large.count()) === 0, { label: "Escape closes the painting" });
    check(await plate.isVisible(), "Escape closes the painting alone");
  },
};
