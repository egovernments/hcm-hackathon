type Asked = Error & { code?: string; saved?: unknown; texts?: { at: string; text: string }[] };
/** The sharing service may ask first, because a number somebody typed is about to reach people who see less. A yes sends the same again with exactly
    those texts; a no leaves everything as it is. It never asks twice about the same words. */
export async function askFirst<T>(send: (body: unknown) => Promise<T>, body: unknown, yes: (words: string) => boolean): Promise<T> {
  try { return await send(body); } catch (x) {
    const e = x as Asked, was = body as { typedOk?: string[] }, more = e.code === "TYPED_NUMBERS" ? e.texts?.filter((t) => !was.typedOk?.includes(t.text)) : null;
    if (!more?.length || !yes(`${e.message}\n\n${more.map((t) => t.text.slice(0, 200)).join("\n")}\n\nGo on?`)) throw x;
    return askFirst(send, { ...was, ...(e.saved ? { saved: e.saved } : {}), typedOk: [...(was.typedOk ?? []), ...more.map((t) => t.text)] }, yes);
  }
}
