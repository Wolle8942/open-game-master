// A speaker's face in the story log opens the portrait at full size: a
// click, a tap or a held finger. The log keeps drawing the small copy; the
// enlarged view shows the original and only the name already beside the
// line. A held finger on a player's line opens the picture, not the line's
// menu, and lifting it does not close the picture again.
import { axeViolations, check, eventually, untilStill } from "../lib.mjs";

const visible = (locator) => locator.locator("visible=true");

export default {
  name: "face-portrait",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, root, ids, viewport } = t;
    // This server paints nothing; said to have a painter, it offers the
    // button and refuses the picture.
    let painter = true;
    await page.route("**/api/capabilities", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, images: { ...body.images, configured: painter } } });
    });
    await t.open(`/campaigns/${ids.facePortraitTables[viewport]}`);
    const face = (name) => visible(page.locator(`${root}[data-face-portrait][aria-label="Enlarge the portrait of ${name}"]`)).last();
    const marla = face("Marla Venn");
    await eventually(() => marla.count(), { timeoutMs: 30_000, label: "Marla's face beside her line" });
    await marla.scrollIntoViewIfNeeded();
    await untilStill(page);
    check(/[?&]w=256/.test((await marla.locator("img").getAttribute("src")) ?? ""), "the log draws the small copy");
    const faults = await axeViolations(page, `${root}.narration`);
    check(!faults.length, `axe on the passage: ${JSON.stringify(faults).slice(0, 400)}`);
    await t.shot("log");

    const dialog = page.getByRole("dialog");
    const opened = async (name) => {
      await eventually(() => visible(dialog).count(), { label: `${name}'s portrait opens` });
      const picture = dialog.locator("img").first();
      await eventually(() => picture.evaluate((image) => image.complete && image.naturalWidth > 0), { label: "the picture loads" });
      check(((await dialog.locator("p").first().textContent()) ?? "") === name, "it carries the name beside the line");
      return picture;
    };
    const closed = () => eventually(async () => (await dialog.count()) === 0, { label: "the portrait closes" });

    await t.tap(marla);
    const picture = await opened("Marla Venn");
    check((await picture.evaluate((image) => image.naturalWidth)) === 1200, "the original, not the small copy");
    await untilStill(page);
    const box = await picture.boundingBox();
    check(box && box.width >= (viewport === "phone" ? 350 : 800), `shown large (${box?.width})`);
    await t.shot("large");
    // Whoever runs the table may have an NPC's face painted again. Refused,
    // the button says so and can be pressed again.
    const again = dialog.getByTestId("repaint-face");
    check((await again.count()) === 1, "an NPC's face offers a new portrait");
    const button = await again.boundingBox();
    check(button && button.height >= 40 && button.y + button.height <= (page.viewportSize()?.height ?? 800), "the button fits the screen");
    await t.tap(again);
    await eventually(() => dialog.getByRole("alert").count(), { label: "the refusal is told" });
    check(await again.isEnabled(), "and it can be asked again");
    // A press beside the picture closes it.
    await page.mouse.click(12, (page.viewportSize()?.height ?? 800) - 12);
    await closed();

    if (viewport !== "phone") {
      await marla.focus();
      await page.keyboard.press("Enter");
      await opened("Marla Venn");
      await page.keyboard.press("Escape");
      await closed();
      check(await marla.evaluate((button) => button === document.activeElement), "the focus returns to the face");
      painter = false;
      await t.open(`/campaigns/${ids.facePortraitTables[viewport]}`);
      await eventually(() => marla.count(), { timeoutMs: 30_000, label: "Marla's face again" });
      await t.tap(marla);
      await opened("Marla Venn");
      check((await dialog.getByTestId("repaint-face").count()) === 0, "without a painter no new portrait is offered");
      return;
    }
    const cdp = await page.context().newCDPSession(page);
    for (const name of ["Marla Venn", "Corra Venn"]) {
      const held = face(name);
      await held.scrollIntoViewIfNeeded();
      await untilStill(page);
      const at = await held.boundingBox();
      const point = { x: at.x + at.width / 2, y: at.y + at.height / 2 };
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await opened(name);
      check((await dialog.getByTestId("repaint-face").count()) === (name === "Marla Venn" ? 1 : 0), `${name}: only an NPC's face is painted again here`);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForTimeout(400);
      check((await visible(dialog).count()) === 1, `${name}: still open once the finger lifts`);
      check((await page.getByRole("menu").count()) === 0, `${name}: no menu beside it`);
      await page.keyboard.press("Escape");
      await closed();
    }
  },
};
