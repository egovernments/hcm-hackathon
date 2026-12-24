/** The file types by the name the user knows them by. */
export const FORMATS = { xlsx: "Excel", csv: "CSV", pdf: "PDF" };

/** A row count grouped the way the user's language writes numbers. */
export const formatNumber = (value, language = "en_IN") => value.toLocaleString(language.replace("_", "-"));

/** Reports and templates made by the user carry a `name`; the sample ones carry a `nameKey`. */
export const nameOf = (item, t) => item.name || t(item.nameKey);

/** A Date as yyyy-mm-dd in the browser's own time zone, as date inputs expect. */
export const isoDay = (date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
