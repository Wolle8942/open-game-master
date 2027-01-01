// The composer's mic under a finger. On an iPad it opened the microphone
// afresh for each press, up to a second, and a tap or a short hold was over
// before that and left nothing, not even a word why. A press let go and made
// again in that second opened two microphones and never closed one; and a
// recording that ended by itself left the button dead. Real touches on a
// stand-in microphone that opens slowly; the words come from a stand-in
// /api/stt.
import { check, eventually, sleep } from "../lib.mjs";

const OPENS_MS = 700;

function rigMicrophone(opensMs) {
  const rig = { asked: 0, tracks: [], recorders: [] };
  window.__mic = rig;
  const context = new AudioContext();
  navigator.mediaDevices.getUserMedia = async () => {
    rig.asked += 1;
    await new Promise((resolve) => setTimeout(resolve, opensMs));
    const out = context.createMediaStreamDestination();
    const tone = context.createOscillator();
    tone.connect(out);
    tone.start();
    await context.resume();
    rig.tracks.push(out.stream.getAudioTracks()[0]);
    return out.stream;
  };
  const Recorder = window.MediaRecorder;
  window.MediaRecorder = class extends Recorder {
    constructor(...args) {
      super(...args);
      rig.recorders.push(this);
    }
  };
}

const heard = (page) =>
  page.evaluate(() => ({
    asked: window.__mic.asked,
    live: window.__mic.tracks.filter((track) => track.readyState === "live").length,
    recording: window.__mic.recorders.filter((recorder) => recorder.state === "recording").length,
    takes: window.__mic.recorders.length,
  }));

export default {
  name: "talk-button",
  viewports: ["phone"],
  async run(t) {
    const { page, root, ids } = t;
    let clips = 0;
    await page.route("**/api/capabilities", async (route) => {
      const answer = await (await route.fetch()).json();
      await route.fulfill({ json: { ...answer, stt: { configured: true, backend: "openai", wantsWav: true } } });
    });
    await page.route("**/api/stt", (route) => {
      clips += 1;
      return route.fulfill({ json: { text: `take ${clips}` } });
    });
    await t.open(`/campaigns/${ids.quietId}`);
    const box = page.locator(`${root}[data-tour="composer-input"] textarea`).locator("visible=true").first();
    const mic = page.locator(`${root}[data-tour="composer-talk"]`).locator("visible=true").first();
    await eventually(() => mic.count(), { timeoutMs: 30_000, label: "the composer's mic" });
    await page.evaluate(rigMicrophone, OPENS_MS);
    await box.fill("");

    const touch = await page.context().newCDPSession(page);
    const finger = async (type) => {
      const at = await mic.boundingBox();
      const touchPoints = type === "touchStart" ? [{ x: at.x + at.width / 2, y: at.y + at.height / 2 }] : [];
      await touch.send("Input.dispatchTouchEvent", { type, touchPoints });
    };
    const tap = async () => {
      await finger("touchStart");
      await sleep(60);
      await finger("touchEnd");
    };
    const listening = (label) => eventually(async () => (await heard(page)).recording === 1, { label });
    const closed = async (label) => {
      await eventually(async () => (await heard(page)).live === 0, { label: `${label}: the microphone closed` });
      check((await heard(page)).recording === 0, `${label}: nothing still records`);
    };
    const words = (text) => eventually(async () => (await box.inputValue()) === text, { label: `the box reads "${text}"` });

    // Held: talks until let go.
    await finger("touchStart");
    await listening("a held take");
    await sleep(800);
    await finger("touchEnd");
    await words("take 1");
    await closed("held");

    // Tapped: over before the microphone opened, and it listens all the same.
    await tap();
    await listening("a tapped take");
    await sleep(800);
    await t.shot("listening");
    check((await heard(page)).recording === 1, "the tapped take goes on with no finger on it");
    await tap();
    await words("take 1 take 2");
    await closed("tapped");

    // Held, but let go before the microphone was open: said, not swallowed.
    await finger("touchStart");
    await sleep(500);
    await finger("touchEnd");
    const hint = page.locator(`${root}[data-dictation-hint]`).locator("visible=true").first();
    await eventually(() => hint.count(), { label: "the hint about the microphone" });
    check(/not open yet/.test((await hint.textContent()) ?? ""), `the hint says why (${await hint.textContent()})`);
    await closed("let go early");

    // Let go early and pressed again at once: one microphone, one recording.
    const before = await heard(page);
    await finger("touchStart");
    await sleep(450);
    await finger("touchEnd");
    await finger("touchStart");
    await listening("the second press");
    await sleep(OPENS_MS + 300);
    const both = await heard(page);
    check(both.takes === before.takes + 1 && both.asked === before.asked + 1, `one take for two quick presses (${JSON.stringify(both)})`);
    await finger("touchEnd");
    await words("take 1 take 2 take 3");
    await closed("pressed twice");

    // The system asks for the microphone, and takes the finger: the answer
    // still starts the take.
    await finger("touchStart");
    await sleep(500);
    await finger("touchCancel");
    await listening("the take after the question");
    await sleep(500);
    await tap();
    await words("take 1 take 2 take 3 take 4");
    await closed("after the question");

    // The system ends the recording (a call): the next press still works.
    await tap();
    await listening("a take to interrupt");
    await sleep(600);
    await page.evaluate(() => window.__mic.recorders.at(-1).stop());
    await words("take 1 take 2 take 3 take 4 take 5");
    await tap();
    await listening("the take after the interruption");
    await sleep(500);
    await tap();
    await words("take 1 take 2 take 3 take 4 take 5 take 6");
    await closed("after the interruption");
  },
};
