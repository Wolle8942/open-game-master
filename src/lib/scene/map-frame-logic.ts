// The part of a map worth showing. A room is painted small on a wide sheet of
// blank paper, so rooms found later can be added to the same picture
// (art-direction.ts MAP_MARGIN); until they are, a screen shows the drawn part
// alone. Measured off the picture, not stored: a room added later widens it by
// itself, and maps painted before this get it too. Pure, so
// scripts/test-map-frame.mjs loads it directly.

// Fractions of the picture's width and height. `width` equals `height`, so
// what is shown keeps the picture's own proportions.
export type MapFrame = { x: number; y: number; width: number; height: number };

// The size the picture is measured at.
export const FRAME_ACROSS = 192;
export const FRAME_DOWN = 128;

const CELL = 4;
// How far a pixel is from the paper's colour before it counts as drawn. Old
// parchment is blotched, and so is its painted grain.
const DRAWN = 70;
// The share of a cell that has to be drawn, so a stain or a fold does not count.
const CELL_DRAWN = 0.3;
// Paper left around the drawing, as a share of the picture.
const ROOM = 0.035;
// Under this the picture would be blown up past what its pixels hold.
const SMALLEST = 0.45;
// Over this there is next to nothing to cut away.
const LARGEST = 0.88;

function middle(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

// Null when the picture is shown whole: no blank paper at its edge, or the
// drawing fills it. `data` is RGBA, FRAME_ACROSS by FRAME_DOWN.
export function mapFrame(data: ArrayLike<number>): MapFrame | null {
  const across = FRAME_ACROSS;
  const down = FRAME_DOWN;
  const edge: number[] = [];
  for (let x = 0; x < across; x += 1) edge.push(4 * across + x, (down - 5) * across + x);
  for (let y = 0; y < down; y += 1) edge.push(y * across + 4, y * across + across - 5);
  const [red, green, blue] = [0, 1, 2].map((part) => middle(edge.map((at) => data[at * 4 + part])));
  const drawn = (at: number) => Math.hypot(data[at * 4] - red, data[at * 4 + 1] - green, data[at * 4 + 2] - blue) > DRAWN;
  // Paper is bright; a night street or a cave's rock at the edge is the map.
  if ((red + green + blue) / 3 < 140 || edge.filter(drawn).length > edge.length * 0.1) {
    return null;
  }
  const columns = across / CELL;
  const rows = down / CELL;
  const full = (column: number, row: number) => {
    let count = 0;
    for (let y = 0; y < CELL; y += 1) for (let x = 0; x < CELL; x += 1) if (drawn((row * CELL + y) * across + column * CELL + x)) count += 1;
    return count >= CELL * CELL * CELL_DRAWN;
  };
  let [left, top, right, bottom] = [columns, rows, -1, -1];
  // The outermost cells are the sheet's own worn edge.
  for (let row = 1; row < rows - 1; row += 1) {
    for (let column = 1; column < columns - 1; column += 1) {
      if (full(column, row)) {
        left = Math.min(left, column);
        right = Math.max(right, column);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
      }
    }
  }
  if (right < 0) {
    return null;
  }
  const size = Math.max(SMALLEST, (right + 1 - left) / columns + 2 * ROOM, (bottom + 1 - top) / rows + 2 * ROOM);
  if (size > LARGEST) {
    return null;
  }
  const from = (start: number, end: number) => Math.min(1 - size, Math.max(0, (start + end) / 2 - size / 2));
  return { x: from(left / columns, (right + 1) / columns), y: from(top / rows, (bottom + 1) / rows), width: size, height: size };
}
