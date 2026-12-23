// Settings of the web app, read once from Vite's VITE_* variables. Nothing secret belongs here: the bundle is public.

const env = import.meta.env;

function text(name: string, fallback: string): string {
  const value = env[name] as string | undefined;
  return value && value.trim() !== "" ? value.trim() : fallback;
}

export const config = {
  /** How often the live screens ask the engine for news, in milliseconds. */
  pollMs: Number(text("VITE_POLL_MS", "2500")) || 2500,
  map: {
    // The tile server only sees which squares of the map are shown, never flag data. Tiles are optional: without them the
    // map still shows every marker on a plain background.
    // The server's security policy allows *.tile.openstreetmap.org, which does not cover the host without a subdomain.
    tilesUrl: text("VITE_MAP_TILES_URL", "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"),
    attribution: text("VITE_MAP_TILES_ATTRIBUTION", "&copy; OpenStreetMap contributors"),
    /** "none" turns tiles off entirely (for a machine with no internet access). */
    tiles: text("VITE_MAP_TILES", "on") !== "none",
  },
} as const;
