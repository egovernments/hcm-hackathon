// Which names fit on a map without lying over each other. No UI here.

export interface LabelBox {
  id: string;
  /** Where the middle of the name goes. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How wide the place is on the screen. */
  room: number;
}

const HANG_OVER = 1.25; // a name may be a bit wider than its place

/** The widest places first: they lose their name last. */
export function labelsThatFit(boxes: LabelBox[]): Set<string> {
  const placed: LabelBox[] = [];
  for (const box of [...boxes].sort((a, b) => b.room - a.room))
    if (box.width <= box.room * HANG_OVER && !placed.some((other) => overlap(box, other))) placed.push(box);
  return new Set(placed.map((b) => b.id));
}

function overlap(a: LabelBox, b: LabelBox): boolean {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;
}
