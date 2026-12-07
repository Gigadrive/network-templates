// The geometry every room shares with its players' browsers.
//
// The finished picture fills a frame whose top-left corner is (0, 0) on the table. Pieces are
// PIECE_WIDTH units wide and as tall as the picture's shape makes them. Joined pieces form a
// group, and a group stores one offset: where the frame's corner would be if the group were the
// whole picture. A piece at column c and row r of a group at (x, y) therefore sits at
// (x + c * width, y + r * height), and two groups fit together exactly when their offsets match.

export const PIECE_WIDTH = 100;

export interface Grid {
  cols: number;
  rows: number;
  /** Width over height of the picture. */
  aspect: number;
}

export interface Layout extends Grid {
  pieceWidth: number;
  pieceHeight: number;
  frameWidth: number;
  frameHeight: number;
  /** The table around the frame: pieces may be put down anywhere inside it. */
  table: { left: number; top: number; right: number; bottom: number };
}

/** A grid close to `count` pieces whose pieces come out nearly square for this picture. */
export function gridFor(count: number, aspect: number): Grid {
  const rows = Math.max(2, Math.round(Math.sqrt(count / aspect)));
  const cols = Math.max(2, Math.round(count / rows));
  return { cols, rows, aspect };
}

export function layoutOf(grid: Grid): Layout {
  const frameWidth = grid.cols * PIECE_WIDTH;
  const frameHeight = frameWidth / grid.aspect;
  const margin = Math.max(frameWidth, frameHeight) * 0.6;
  return {
    ...grid,
    pieceWidth: PIECE_WIDTH,
    pieceHeight: frameHeight / grid.rows,
    frameWidth,
    frameHeight,
    table: { left: -margin, top: -margin * 0.75, right: frameWidth + margin, bottom: frameHeight + margin * 0.75 },
  };
}

/** A group: its offset, and whether it sits in the frame, where it can no longer be moved. */
export interface Group {
  x: number;
  y: number;
  locked: boolean;
}

/**
 * Scatters every piece on the table around the frame, each piece its own group. Pieces go into
 * shuffled slots on a loose grid that keeps clear of the frame, so they rarely overlap and the
 * empty frame is the first thing everyone sees.
 */
export function scatter(layout: Layout, random: () => number = Math.random): { groups: Map<number, Group>; pieceGroup: number[] } {
  const { cols, rows, pieceWidth: w, pieceHeight: h, frameWidth, frameHeight, table } = layout;
  const pad = Math.min(w, h) * 0.3;
  const stepX = w * 1.35;
  const stepY = h * 1.35;
  const slots: [number, number][] = [];
  for (let y = table.top + pad; y + h + pad <= table.bottom; y += stepY) {
    for (let x = table.left + pad; x + w + pad <= table.right; x += stepX) {
      const overFrame = x + w > -pad && x < frameWidth + pad && y + h > -pad && y < frameHeight + pad;
      if (!overFrame) slots.push([x, y]);
    }
  }
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [slots[i], slots[j]] = [slots[j]!, slots[i]!];
  }

  const groups = new Map<number, Group>();
  const pieceGroup: number[] = [];
  for (let piece = 0; piece < cols * rows; piece++) {
    const col = piece % cols;
    const row = Math.floor(piece / cols);
    // More pieces than slots only happens on a very wide or tall picture; those share a slot.
    const [sx, sy] = slots[piece % Math.max(1, slots.length)] ?? [table.left, table.top];
    const px = sx + (random() - 0.5) * (stepX - w);
    const py = sy + (random() - 0.5) * (stepY - h);
    groups.set(piece, { x: px - col * w, y: py - row * h, locked: false });
    pieceGroup.push(piece);
  }
  return { groups, pieceGroup };
}

/** How far apart two offsets may be and still snap together, in table units. */
export const snapDistance = (layout: Layout) => Math.min(layout.pieceWidth, layout.pieceHeight) * 0.2;

/** The pieces that share an edge with this one in the finished picture. */
export function neighbours(piece: number, cols: number, rows: number): number[] {
  const col = piece % cols;
  const row = Math.floor(piece / cols);
  const result: number[] = [];
  if (col > 0) result.push(piece - 1);
  if (col < cols - 1) result.push(piece + 1);
  if (row > 0) result.push(piece - cols);
  if (row < rows - 1) result.push(piece + cols);
  return result;
}

/**
 * Keeps a group's offset on the table: at least a quarter of every piece stays inside it, so
 * nothing can be dragged out of reach.
 */
export function clampOffset(layout: Layout, pieces: number[], x: number, y: number): { x: number; y: number } {
  const { cols, pieceWidth: w, pieceHeight: h, table } = layout;
  let minCol = Infinity;
  let maxCol = -Infinity;
  let minRow = Infinity;
  let maxRow = -Infinity;
  for (const piece of pieces) {
    const col = piece % cols;
    const row = Math.floor(piece / cols);
    minCol = Math.min(minCol, col);
    maxCol = Math.max(maxCol, col);
    minRow = Math.min(minRow, row);
    maxRow = Math.max(maxRow, row);
  }
  const loX = table.left - minCol * w - w * 0.75;
  const hiX = table.right - (maxCol + 1) * w + w * 0.75;
  const loY = table.top - minRow * h - h * 0.75;
  const hiY = table.bottom - (maxRow + 1) * h + h * 0.75;
  return { x: Math.min(hiX, Math.max(loX, x)), y: Math.min(hiY, Math.max(loY, y)) };
}
