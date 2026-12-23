/** The usual choice for every question (the first option), so a preview can be shown at once. */
export const defaultAnswers = (report) => Object.fromEntries(report.prompts.map((prompt) => [prompt.id, prompt.options[0]]));

/** An answer as it reads in the chat, naming what was answered: "Area: Province A". */
export const answerLine = (label, value) => `${label}: ${value}`;
