// What a person reads when no file comes. A refusal isn't a fault of ours, and trying again doesn't help: the sharing service says why, for instance
// that no part of the report is open to their role. Only a real fault is called one.
const AGAIN = "The file could not be made. Your report is safe; try again in a minute.";
export const noFile = (status, text) => status === 422 || status === 403 ? { status, title: "There is no file for this report", text: text ?? AGAIN } : { status: 502, title: "The file could not be made", text: text ?? AGAIN };
