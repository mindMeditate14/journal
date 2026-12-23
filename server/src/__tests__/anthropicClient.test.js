import { describe, it, expect, vi, beforeEach } from 'vitest';

const create = vi.fn();

vi.mock('@anthropic-ai/sdk', () => {
  class APIError extends Error {}
  class Anthropic {
    constructor() {
      this.messages = { create };
    }
  }
  Anthropic.APIError = APIError;
  return { default: Anthropic };
});

const { generateText, generateJson, extractJson, getAnthropicModel } = await import('../services/anthropicClient.js');

const reply = (content, stop_reason = 'end_turn') => ({ content, stop_reason });

describe('anthropicClient', () => {
  beforeEach(() => {
    create.mockReset();
    process.env.ANTHROPIC_API_KEY = 'test-key';
    delete process.env.ANTHROPIC_MODEL;
  });

  it('uses claude-haiku-5-5 and ignores any other ANTHROPIC_MODEL value', () => {
    expect(getAnthropicModel()).toBe('claude-haiku-5-5');
    process.env.ANTHROPIC_MODEL = 'claude-opus-5-5';
    expect(getAnthropicModel()).toBe('claude-haiku-5-5');
  });

  it('fails with 503 when ANTHROPIC_API_KEY is missing', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    await expect(generateText({ prompt: 'hi' })).rejects.toMatchObject({ status: 503 });
    expect(create).not.toHaveBeenCalled();
  });

  it('returns only text blocks and sends no sampling parameters', async () => {
    create.mockResolvedValue(reply([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Hello' }]));
    await expect(generateText({ system: 'S', prompt: 'hi', maxTokens: 4000 })).resolves.toBe('Hello');
    const body = create.mock.calls[0][0];
    expect(body).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 4000, system: 'S' });
    expect(body).not.toHaveProperty('temperature');
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('rejects refusals and truncated replies', async () => {
    create.mockResolvedValueOnce(reply([], 'refusal'));
    await expect(generateText({ prompt: 'x' })).rejects.toMatchObject({ status: 422 });
    create.mockResolvedValueOnce(reply([{ type: 'text', text: '{"a":' }], 'max_tokens'));
    await expect(generateJson({ prompt: 'x' })).rejects.toThrow(/incomplete/);
  });

  it('parses fenced JSON', async () => {
    create.mockResolvedValue(reply([{ type: 'text', text: '```json\n{"ok":true}\n```' }]));
    await expect(generateJson({ prompt: 'x' })).resolves.toEqual({ ok: true });
    expect(extractJson('noise {"a":1} more')).toEqual({ a: 1 });
    expect(extractJson('not json')).toBeNull();
  });
});
