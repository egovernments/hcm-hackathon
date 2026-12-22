/** Step, status and code only: an error message here can quote the prompt, transcript or reply. */
export function analyseLogDetail(err: unknown): string {
  const e = (err ?? {}) as Record<string, unknown>;
  const why = /ANTHROPIC_API_KEY/.test(String(e['message']))
    ? 'MISSING_API_KEY'
    : (e['errorCode'] ?? e['type'] ?? e['code'] ?? (err as object | undefined)?.constructor?.name);
  return `analyse: status=${String(e['status'] ?? 'none')} code=${String(why ?? 'unknown')}`;
}
