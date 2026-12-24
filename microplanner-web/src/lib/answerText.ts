// The assistant answers in plain text: sentences, and lists whose lines start with a dash or a number. No UI here.

export interface TextBlock {
  kind: "text" | "list" | "numbered";
  lines: string[];
}

const DASH = /^\s*[-–•*]\s+/;
const NUMBER = /^\s*\d{1,2}[.)]\s+/;
/** Signs of formatted text that the AI sometimes adds: "## Title", "**bold**", "`code`". */
const HEADING = /^\s*#{1,6}\s+/;
const EMPHASIS = /\*\*(.+?)\*\*|__(.+?)__|`(.+?)`/g;

/** Lines that belong together: one paragraph or one list. An empty line ends a paragraph. */
export function inBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let open = false; // the last block still takes lines
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      open = false;
      continue;
    }
    const kind = DASH.test(line) ? "list" : NUMBER.test(line) ? "numbered" : "text";
    const start = { list: DASH, numbered: NUMBER, text: HEADING }[kind];
    const words = line
      .replace(start, "")
      .replace(EMPHASIS, (_, bold?: string, under?: string, code?: string) => bold ?? under ?? code ?? "")
      .trim();
    const last = blocks.at(-1);
    if (last && last.kind === kind && (open || kind !== "text")) last.lines.push(words);
    else blocks.push({ kind, lines: [words] });
    open = true;
  }
  return blocks;
}
