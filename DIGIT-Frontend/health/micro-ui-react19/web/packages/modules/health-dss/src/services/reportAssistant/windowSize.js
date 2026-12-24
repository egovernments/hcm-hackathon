/** The size the user gave the chat window, in pixels. It is remembered in this browser. */

const KEY = "ra-chat-size";
const MIN = { width: 320, height: 384 };
const MARGIN = 48;
const STEP = 24;

export const LARGE = { width: 960, height: Infinity };

const between = (low, value, high) => Math.round(Math.max(Math.min(low, high), Math.min(value, high)));

/** The size kept readable, and inside the screen. */
export const clampSize = ({ width, height }, screen) => ({
  width: between(MIN.width, width, screen.width - MARGIN),
  height: between(MIN.height, height, screen.height - MARGIN),
});

/** The window is held at its bottom right, so it grows to the left and upwards. */
export const draggedSize = (start, { x, y }) => ({ width: start.width + start.x - x, height: start.height + start.y - y });

/** One step with an arrow key; nothing for any other key. */
export const steppedSize = ({ width, height }, key) =>
  ({
    ArrowLeft: { width: width + STEP, height },
    ArrowRight: { width: width - STEP, height },
    ArrowUp: { width, height: height + STEP },
    ArrowDown: { width, height: height - STEP },
  })[key];

export const loadSize = () => {
  try {
    const { width, height } = JSON.parse(localStorage.getItem(KEY));
    return width > 0 && height > 0 ? { width: Number(width), height: Number(height) } : null;
  } catch {
    return null;
  }
};

/** No size means the normal one. */
export const saveSize = (size) => {
  try {
    if (size) localStorage.setItem(KEY, JSON.stringify(size));
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage the size lasts until the window closes.
  }
};
