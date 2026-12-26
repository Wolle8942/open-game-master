// One person listed twice. The lead of an AI-run table plays behind the
// spoiler shield and finds "Bart" and "Bartholomew Finch" in the Codex: it
// asks whether the two are one person, naming nobody the party has not met,
// and folds them into one entry with the name and portrait the lead picks.
// The entry's Undo makes them two again.
import { axeViolations, check, eventually, openPanelTab, untilStill } from "../lib.mjs";

export default {
  name: "codex-merge",
  viewports: ["desktop", "phone"],
  async run(t) {
    const { page, ids, api, base, root, viewport } = t;
    const table = ids.twinTables[viewport];
    const shield = await api.put(`${base}/api/campaigns/${table.id}/spoiler-shield`, { data: { on: true } });
    check(shield.ok(), `the shield answered ${shield.status()}`);
    await t.open(`/campaigns/${table.id}`);
    await openPanelTab(t, "story");
    const pill = page.locator(`${root}[data-pill-group] button`, { hasText: /^\s*Codex\s*$/ }).locator("visible=true").first();
    await eventually(() => pill.count(), { timeoutMs: 30_000, label: "the Codex section" });
    await t.tap(pill);
    const panel = page.locator(`${root}[data-codex-panel]`).locator("visible=true").first();
    const asked = panel.locator("[data-codex-suggestion]");
    await eventually(() => asked.count(), { timeoutMs: 30_000, label: "the question" });
    const question = await asked.innerText();
    check(/Bart/.test(question) && /Bartholomew Finch/.test(question), `it names the two (${question})`);
    check(!/Unmet/.test(await panel.innerText()), "nobody the party has not met is named");
    await t.shot("question");
    await t.tap(asked.getByRole("button", { name: "Yes, merge them" }));
    const dialog = page.getByRole("dialog").filter({ hasText: "Which name stays?" }).locator("visible=true").first();
    await eventually(() => dialog.count(), { timeoutMs: 20_000, label: "the dialog" });
    check(await dialog.getByRole("radio", { name: "Bartholomew Finch", exact: true }).isChecked(), "the full name is the one offered to stay");
    await untilStill(page);
    const faults = await axeViolations(page, '[role="dialog"]');
    check(!faults.length, `axe: ${JSON.stringify(faults)}`);
    await t.shot("dialog");
    await t.tap(dialog.getByRole("button", { name: "Merge into one" }));
    const undo = page.getByRole("button", { name: "Undo the merge" }).locator("visible=true").first();
    await eventually(() => undo.count(), { timeoutMs: 20_000, label: "the merged entry" });
    await untilStill(page);
    await t.shot("merged");
    const people = async () => (await (await api.get(`${base}/api/campaigns/${table.id}/codex`)).json()).entries.map((entry) => entry.name);
    check((await people()).length === 1, `one person is left (${await people()})`);
    await t.tap(undo);
    await eventually(async () => (await people()).length === 2, { timeoutMs: 20_000, label: "two people again" });
  },
};
