import Anthropic from '@anthropic-ai/sdk';

// US dollars for a million tokens, prompts up to 100,000 tokens: [in, out]. A model that is not here gets no cost.
const PRICES = { 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-6': [2, 10], 'claude-opus-5-6': [4, 20] };
export function costOf(model, u) {
  const p = PRICES[model];
  if (!p) return null;
  return ((u.input_tokens ?? 0) * p[0] + (u.cache_creation_input_tokens ?? 0) * p[0] * 1.25 + (u.cache_read_input_tokens ?? 0) * p[0] * 0.1 + (u.output_tokens ?? 0) * p[1]) / 1e6;
}

// The one place that talks to Claude. It holds no rules of its own.
export function createClaude({ claudeKey, claudeModel }) {
  if (!claudeKey) return null;
  const client = new Anthropic({ apiKey: claudeKey, timeout: 30000, maxRetries: 1 });
  return {
    model: claudeModel,
    async next({ system, tools, messages, signal, onText }) {
      const stream = client.messages.stream({
        model: claudeModel, max_tokens: 6000, output_config: { effort: 'low' }, cache_control: { type: 'ephemeral' },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: tools.map((t) => ({ ...t, eager_input_streaming: true })), messages,
      }, { signal });
      stream.on('text', (_, soFar) => onText(soFar));
      return stream.finalMessage();
    },
  };
}
