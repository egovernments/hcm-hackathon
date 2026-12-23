/** Organisation logos: read from a file to send to the calendar service, and shown from the paths it gives. */
import { getConfig } from "../config/appConfig";

export const LOGO_TYPES = /^image\/(png|svg\+xml|jpeg)$/;
/** The service's own limit (PartnerLogoService). */
export const LOGO_MAX_BYTES = 512 * 1024;

/** The address of a logo path from the service ("/v1/partners/.../logo?v=1"); "" when there is none, or for any other address. */
export const logoSrc = (path) => (/^\/v1\//.test(path || "") ? `${getConfig("CALENDAR_API_URL")}${path}` : "");

/** Why a chosen file cannot be a logo: "type", "size", or null when it can. */
export const logoProblem = (file) => (!LOGO_TYPES.test(file.type) ? "type" : file.size > LOGO_MAX_BYTES ? "size" : null);

/** The file as a data URL, as the service takes it. */
export const readLogo = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
