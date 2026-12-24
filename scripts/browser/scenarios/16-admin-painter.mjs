// One agent program can tell the story while another paints: the admin page
// asks who paints apart from who narrates, says so when the storyteller has
// no image tool, and shows the painter's own setup steps. Nothing is saved:
// the rig only looks.
import { check, eventually, sleep } from "../lib.mjs";

export default {
  name: "admin-painter",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, root } = t;
    await t.open("/admin");
    const section = page.locator(`${root}#admin-harness`).first();
    const claude = section.locator('[role="radio"]').filter({ hasText: "Claude Code" });
    await eventually(() => claude.count(), { timeoutMs: 60_000, label: "the agent program cards" });
    await t.tap(claude.first());
    const block = section.locator("[data-painter]").first();
    await eventually(() => block.count(), { label: "the painter's own block" });
    check(/Claude Code tells the story but cannot paint/.test(await block.innerText()), "says the storyteller cannot paint");

    const picker = block.locator('button[aria-haspopup="listbox"], [role="combobox"], select').first();
    const box = await picker.boundingBox();
    check(box && box.height >= 36, `the painter picker is a real target (${box?.height}px tall)`);
    await t.tap(picker);
    const codex = page.locator('[role="option"]').filter({ hasText: /^Codex/ }).first();
    await eventually(() => codex.count(), { label: "Codex among the painters" });
    check((await page.locator('[role="option"]').filter({ hasText: /^(Pi|opencode)/ }).count()) === 0, "only programs that paint are offered");
    await t.tap(codex);
    await eventually(async () => /Let it paint for the tables/.test(await block.innerText()), { label: "the painter's switch" });
    check((await claude.first().getAttribute("aria-checked")) === "true", "Claude Code still tells the story");
    check(await block.getByRole("switch").first().isDisabled(), "it paints for no table before its own test picture");
    await block.scrollIntoViewIfNeeded();
    await sleep(1_200);
    await t.shot("codex-paints");
  },
};
