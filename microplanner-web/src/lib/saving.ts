// What is being saved right now. A page that opens waits for it, so it never shows what was there before.

const running = new Set<Promise<unknown>>();

export function isSaving<T>(request: Promise<T>): Promise<T> {
  const done = request.catch(() => undefined).finally(() => running.delete(done));
  running.add(done);
  return request;
}

/** Whether it worked or not: who saves also says when it did not. */
export async function allSaved(): Promise<void> {
  await Promise.all(running);
}
