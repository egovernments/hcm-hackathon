// Returns the key itself, so tests can assert on localization codes.
module.exports = { useTranslation: () => ({ t: (key) => key }) };
