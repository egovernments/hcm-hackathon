/** How a campaign is shown in the picker: "name (number)". */
export const campaignLabel = ({ campaign, name }) => (name ? `${name} (${campaign})` : campaign);

/** The campaign number in what was typed or picked. A bare number works too. */
export const campaignNumber = (text) => (/\(([^()]*)\)\s*$/.exec(text)?.[1] ?? text).trim();
