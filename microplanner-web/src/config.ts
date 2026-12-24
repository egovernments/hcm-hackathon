// Every setting of the web app, read once from the environment (Vite's VITE_* variables, see .env.example).
// A value that is set but wrong stops the app with a clear message instead of misbehaving later.

const env = import.meta.env;

function text(name: string, fallback: string): string {
  const value = env[name] as string | undefined;
  return value && value.trim() !== "" ? value.trim() : fallback;
}

/** An https address, or nothing when the setting is not set. */
function optionalHttpsUrl(name: string): string | null {
  const value = text(name, "");
  if (!value) return null;
  if (!/^https:\/\/\S+$/.test(value)) throw new Error(`${name} must be an https URL, not "${value}"`);
  return value;
}

/** A file served by this app ("/digit-footer.png") or an https address. */
function imageSource(name: string, fallback: string): string {
  const value = text(name, fallback);
  if (!/^(\/[\w./-]+|https:\/\/\S+)$/.test(value)) {
    throw new Error(`${name} must be a path in this app (/…) or an https URL, not "${value}"`);
  }
  return value;
}

function tileUrl(name: string, fallback: string): string {
  const value = text(name, fallback);
  if (!/^https:\/\/.+\{z\}.*\{x\}.*\{y\}|^https:\/\/.+\{z\}.*\{y\}.*\{x\}/.test(value)) {
    throw new Error(`${name} must be an https tile URL with {z}, {x} and {y}, not "${value}"`);
  }
  return value;
}

export const config = {
  /** The HCM user id sent as X-User-Id. Not authentication: the API trusts it as sent (see SECURITY.md). */
  userId: text("VITE_USER_ID", "u_demo"),

  /** "Powered by DIGIT": the image DIGIT's own apps show in their footer, kept in this app (public/), and the
   * page it leads to, only if one is set. */
  digit: {
    logoUrl: imageSource("VITE_DIGIT_LOGO_URL", "/digit-footer.png"),
    homeUrl: optionalHttpsUrl("VITE_DIGIT_HOME_URL"),
  },

  map: {
    streets: {
      url: tileUrl("VITE_MAP_TILES_URL", "https://tile.openstreetmap.org/{z}/{x}/{y}.png"),
      attribution: text(
        "VITE_MAP_TILES_ATTRIBUTION",
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      ),
    },
    satellite: {
      url: tileUrl(
        "VITE_SATELLITE_TILES_URL",
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ),
      attribution: text("VITE_SATELLITE_TILES_ATTRIBUTION", "Imagery &copy; Esri, Maxar, Earthstar Geographics"),
    },
  },
} as const;
