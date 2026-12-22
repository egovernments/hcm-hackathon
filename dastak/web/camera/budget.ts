// Limits are on base64 characters, what actually goes up the wire.
export const MAX_FRAMES = 15;
export const FRAME_LIMIT = 150_000;
export const SET_LIMIT = 2_000_000;

/** Every frame fits this, so 15 visit frames plus the doorway stay under SET_LIMIT. */
export const MAX_FRAME_CHARS = Math.min(FRAME_LIMIT, Math.floor(SET_LIMIT / (MAX_FRAMES + 1))) - 1;

/** [longest edge in px, JPEG quality], best first. */
export const LADDER: ReadonlyArray<readonly [number, number]> = [
  [1280, 0.7],
  [1280, 0.55],
  [1024, 0.6],
  [1024, 0.45],
  [800, 0.5],
  [640, 0.5],
  [640, 0.35],
  [480, 0.35],
  [320, 0.3],
];

export function encodeWithinBudget(
  render: (maxEdge: number, quality: number) => string,
  maxChars = MAX_FRAME_CHARS,
): string | null {
  for (const [edge, quality] of LADDER) {
    const frame = render(edge, quality);
    if (frame.length > 0 && frame.length <= maxChars) return frame;
  }
  return null;
}
