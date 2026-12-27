// Takes only what really changed from an edited picture. An image model asked
// to change one door hands back a whole new picture: walls a little further
// on, another grain in the wood, sometimes another room altogether. So the
// two are compared, the places that differ are pasted onto the first picture
// with soft edges, and an answer that differs everywhere is refused: it is a
// redraw, whatever it was asked for (reported from play on 2026-12-27).
// Pure: pixels in, pixels out (scripts/test-picture-patch.mjs).

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

export type Patch =
  | { kind: "patched"; picture: Pixels; share: number }
  // Nothing in it is different enough to see.
  | { kind: "same" }
  // Different all over.
  | { kind: "redrawn"; share: number; noise: number };

const CELL = 16;
// How far a cell's mean color must be off before it counts: ink and paper
// painted twice differ by less.
const MIN_DIFFERENCE = 14;
// The usual cell of an honest edit hardly moves at all.
const MAX_NOISE = 12;

function median(values: Float32Array): number {
  const sorted = Float32Array.from(values).sort();
  return sorted.length ? sorted[sorted.length >> 1] : 0;
}

// The hits grown by `by` cells to every side.
function grown(cells: Float32Array, columns: number, rows: number, by: number): Float32Array {
  const out = new Float32Array(cells.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (!cells[y * columns + x]) continue;
      for (let v = Math.max(0, y - by); v <= Math.min(rows - 1, y + by); v++) {
        out.fill(1, v * columns + Math.max(0, x - by), v * columns + Math.min(columns - 1, x + by) + 1);
      }
    }
  }
  return out;
}

function softened(cells: Float32Array, columns: number, rows: number): Float32Array {
  const out = new Float32Array(cells.length);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      let sum = 0;
      let count = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v++) {
        for (let u = Math.max(0, x - 1); u <= Math.min(columns - 1, x + 1); u++) {
          sum += cells[v * columns + u];
          count += 1;
        }
      }
      out[y * columns + x] = sum / count;
    }
  }
  return out;
}

export function patchPicture(before: Pixels, after: Pixels, maxShare: number): Patch {
  const { width, height } = before;
  if (after.width !== width || after.height !== height) {
    throw new Error("Two pictures of different sizes cannot be compared.");
  }
  const columns = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const cells = columns * rows;
  const off = [new Float32Array(cells), new Float32Array(cells), new Float32Array(cells)];
  const counts = new Float32Array(cells);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / CELL) * columns;
    for (let x = 0; x < width; x++) {
      const cell = row + Math.floor(x / CELL);
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) off[c][cell] += after.data[at + c] - before.data[at + c];
      counts[cell] += 1;
    }
  }
  for (const channel of off) {
    for (let cell = 0; cell < cells; cell++) channel[cell] /= counts[cell];
  }
  // The model often warms or darkens the whole sheet a little: that is taken
  // out, or the pasted piece would show as a patch.
  const tint = off.map(median);
  const score = new Float32Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    score[cell] = Math.max(...off.map((channel, c) => Math.abs(channel[cell] - tint[c])));
  }
  const noise = median(score);
  const limit = Math.max(MIN_DIFFERENCE, noise * 4);
  const hits = score.map((value) => (value > limit ? 1 : 0));
  const share = hits.reduce((sum, hit) => sum + hit, 0) / cells;
  if (noise > MAX_NOISE || Math.max(...tint.map(Math.abs)) > 40 || share > maxShare) {
    return { kind: "redrawn", share, noise };
  }
  if (!share) {
    return { kind: "same" };
  }
  const mask = softened(grown(hits, columns, rows, 2), columns, rows);
  const data = new Uint8ClampedArray(before.data);
  for (let y = 0; y < height; y++) {
    // Between the middles of the cells, so the edge runs out softly.
    const gy = Math.min(rows - 1, Math.max(0, (y + 0.5) / CELL - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(rows - 1, y0 + 1);
    for (let x = 0; x < width; x++) {
      const gx = Math.min(columns - 1, Math.max(0, (x + 0.5) / CELL - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(columns - 1, x0 + 1);
      const top = mask[y0 * columns + x0] * (1 - gx + x0) + mask[y0 * columns + x1] * (gx - x0);
      const low = mask[y1 * columns + x0] * (1 - gx + x0) + mask[y1 * columns + x1] * (gx - x0);
      const weight = top * (1 - gy + y0) + low * (gy - y0);
      if (weight <= 0) continue;
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        data[at + c] = before.data[at + c] * (1 - weight) + (after.data[at + c] - tint[c]) * weight;
      }
    }
  }
  return { kind: "patched", picture: { data, width, height }, share };
}
