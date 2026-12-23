/** The areas the assistant offers to choose from, with names a person can read. */

/**
 * The first level below the user's own area that offers a choice: a level with a single area,
 * such as the only province of a country, is passed through.
 */
export const choosableAreas = async (client, criteria) => {
  let areas = (await client.boundaries(criteria)).boundaries;
  // Hierarchies are a handful of levels deep; the limit guards against a loop in the data.
  for (let depth = 0; depth < 8 && areas.length === 1; depth += 1) {
    const { boundaries } = await client.boundaries({ ...criteria, parentCode: areas[0].code });
    if (!boundaries.length) break;
    areas = boundaries;
  }
  return areas;
};

/**
 * The service answers a code as the label when it has no name; HCM's localisation may have one.
 * An area neither can name is left out: nobody can choose between identifiers.
 */
export const withNames = (areas, t) =>
  areas.flatMap((area) => {
    if (area.label && area.label !== area.code) return [area];
    const found = [area.code, `ADMIN_${area.code}`].find((key) => t(key) !== key);
    return found ? [{ ...area, label: t(found) }] : [];
  });

/** The choosable areas, once HCM's boundary names are loaded for those the service has none for. */
export const loadAreas = async (client, criteria) => {
  const areas = await choosableAreas(client, criteria);
  const module = window.globalConfigs?.getConfig("REPORT_BOUNDARY_MODULE") || "hcm-boundary-admin";
  await window.Digit?.LocalizationService.getLocale({ modules: [module], locale: criteria.locale, tenantId: criteria.tenantId }).catch(() => {});
  return areas;
};
