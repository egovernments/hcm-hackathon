// The assistant answers in plain text: sentences, and lists whose lines start with a dash. No UI here.

export interface TextBlock {
  list: boolean;
  lines: string[];
}

const DASH = /^\s*[-–•]\s+/;

/** Lines that belong together: one paragraph or one list. An empty line ends a paragraph. */
export function inBlocks(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let open = false; // the last block still takes lines
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      open = false;
      continue;
    }
    const list = DASH.test(line);
    const last = blocks.at(-1);
    const words = line.replace(DASH, "").trim();
    if (last && last.list === list && (open || list)) last.lines.push(words);
    else blocks.push({ list, lines: [words] });
    open = true;
  }
  return blocks;
}
