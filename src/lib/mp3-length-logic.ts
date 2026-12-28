// How long an MP3 plays, counted off its frames: the narration is clips of
// several voices end to end, and where each begins is known only by adding
// up the ones before it (tts-cues-logic.ts). Anything that is not a frame
// (a tag, noise between two clips) is stepped over; what holds no frame at
// all lasts no time. Pure.

const KBPS_1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
// By the header's version bits: 2.5, reserved, 2, 1.
const HERTZ = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];

export function mp3Seconds(audio: Uint8Array): number {
  let seconds = 0;
  let at = 0;
  while (at + 4 <= audio.length) {
    if (audio[at] === 0x49 && audio[at + 1] === 0x44 && audio[at + 2] === 0x33 && at + 10 <= audio.length) {
      // An ID3 tag gives its own length, seven bits to the byte.
      at += 10 + ((audio[at + 6] << 21) | (audio[at + 7] << 14) | (audio[at + 8] << 7) | audio[at + 9]);
      continue;
    }
    const version = (audio[at + 1] >> 3) & 3;
    const hertz = HERTZ[version]?.[(audio[at + 2] >> 2) & 3];
    const kbps = (version === 3 ? KBPS_1 : KBPS_2)[audio[at + 2] >> 4];
    const layerThree = ((audio[at + 1] >> 1) & 3) === 1;
    if (audio[at] !== 0xff || audio[at + 1] >> 5 !== 7 || !layerThree || !hertz || !kbps) {
      at += 1;
      continue;
    }
    const samples = version === 3 ? 1152 : 576;
    seconds += samples / hertz;
    at += Math.floor(((samples / 8) * kbps * 1000) / hertz) + ((audio[at + 2] >> 1) & 1);
  }
  return seconds;
}
