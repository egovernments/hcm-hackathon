// The few marks Claude may write, taken out of the words and turned into buttons, links and a message to send.
const tidy = (text) => text.replace(/https?:\/\/\S+/g, '').replace(/\*\*|__|^#+\s*/gm, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function readMarks(raw, links) {
  let choices = [];
  let message = null;
  const found = [];
  let text = raw.replace(/\[message\]\s*([\s\S]*?)\s*\[\/message\]/i, (_, m) => { message = tidy(m) || null; return ''; });
  text = text.replace(/\[choices:\s*([^\]\n]*)\]/gi, (_, list) => { choices = list.split('|').map((c) => c.trim()).filter((c) => c && c.length <= 90).slice(0, 5); return ''; });
  text = text.replace(/\[link:\s*([^\]\n]*)\]/gi, (_, id) => { const l = links.get(id.trim()); if (l && !found.includes(l)) found.push(l); return ''; });
  const missed = /\[missed\]/i.test(text);
  const declined = /\[declined\]/i.test(text);
  // A mark written inside a sentence would leave "so ." behind.
  text = text.replace(/(?:,?\s+(?:so|and|but))?\s*\[(?:missed|declined)\]\s*(?=[.!?,])/gi, '');
  text = tidy(text.replace(/\[\/?(?:message|choices|link|missed|declined)\b[^\]\n]*\]?/gi, ''));
  return { text, choices, links: found, message, missed, declined };
}
// The same words while they are still arriving: nothing from the first mark on, as a mark may not be complete yet.
export const beforeMarks = (raw) => tidy(raw.split(/\[(?=\/?(?:message|choices|link|missed|declined|$))|\[\w*$/i)[0]);
