/**
 * The rules as the supervisor reads them: what sets each one off, with the
 * thresholds in force, how serious it is and where it comes from. All from
 * `config/supervisor-flags.json`, so the panel cannot drift from the flags.
 */

import type { Band } from './campaign';
import { FLAG_CODES, fillWords, type Severity, type SupervisorConfig } from './config';

export interface RuleInfo {
  code: string;
  name: string;
  trigger: string;
  severity: Severity;
  enabled: boolean;
  source: string;
}

export const SOURCE_UNKNOWN = 'Source not confirmed';

/** "SPAQ 1 3-11 months, SPAQ 2 12-59 months", from the campaign's age bands. */
function bandWords(bands: Band[]): string {
  return bands
    .map((b) => `${b.id.replace('_', ' ').toUpperCase()} ${b.minAgeMonths}-${b.maxAgeMonths} months`)
    .join(', ');
}

/** Every rule, critical ones first, otherwise in the order the flags are checked. */
export function ruleList(config: SupervisorConfig, bands: Band[]): RuleInfo[] {
  return FLAG_CODES.map((code) => {
    const rule = config.rules[code];
    const values: Record<string, string | number> = { ageBands: bandWords(bands) };
    for (const [key, value] of Object.entries(rule)) if (typeof value === 'number') values[key] = value;
    if (rule.messages) values['messages'] = Object.values(rule.messages).join('; ');
    return {
      code,
      name: rule.name,
      trigger: fillWords(rule.trigger, values),
      severity: rule.severity,
      enabled: rule.enabled,
      source: fillWords(rule.source?.trim() || SOURCE_UNKNOWN, values),
    };
  }).sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
}
