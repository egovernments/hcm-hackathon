import { getConfig } from "../config/appConfig";

/** Where a picture of the calendar service is shown, from its path ("/v1/partners/.../logo?v=1"); "" for anything else. */
export const pictureUrl = (path) => (/^\/v1\//.test(path || "") ? `${getConfig("CALENDAR_API_URL")}${path}` : "");
