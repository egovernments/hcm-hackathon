// Returns the key itself, so tests assert on localization codes.
const t = (key) => key;
module.exports = { useTranslation: () => ({ t }) };
