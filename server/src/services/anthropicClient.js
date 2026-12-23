import Anthropic from '@anthropic-ai/sdk';

/**
 * Shared Anthropic (Claude) client for every AI feature in NexusJournal.
 *
 * Owner rule (NO SURPRISE CHARGES): the only approved model is Claude Haiku 5.5,
 * billed per token, and AI runs only when a person asks for it. Do not call these
 * helpers from scheduled jobs or background workers.
 */
export const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
const ALLOWED_MODELS = new Set([DEFAULT_ANTHROPIC_MODEL]);

export const getAnthropicModel = () => {
  const requested = String(process.env.ANTHROPIC_MODEL || '').trim();
  return ALLOWED_MODELS.has(requested) ? requested : DEFAULT_ANTHROPIC_MODEL;
};

let cachedClient = null;
let cachedKey = null;

const getClient = () => {
  const apiKey = String(process.env.ANTHROPIC_API_KEY || '').trim();
  if (!apiKey) {
    const error = new Error('ANTHROPIC_API_KEY is not configured');
    error.status = 503;
    throw error;
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new Anthropic({ apiKey });
    cachedKey = apiKey;
  }
  return cachedClient;
};

/**
 * Send one request to Claude and return the text of the reply.
 * Throws when the model refuses or the reply was cut off at max_tokens, so callers
 * never save a partial answer.
 */
export const generateText = async ({ system, prompt, maxTokens = 8000 }) => {
  const client = getClient();
  let response;
  try {
    // No temperature/top_p/top_k and no assistant prefill: Haiku 5.5 rejects them.
    response = await client.messages.create({
      model: getAnthropicModel(),
      max_tokens: maxTokens,
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (err) {
    // Do not pass the provider's HTTP status (e.g. 401) through to our own clients.
    const providerStatus = err instanceof Anthropic.APIError ? err.status : undefined;
    console.warn('[anthropicClient] Claude request failed:', providerStatus || '', err?.message);
    const error = new Error(
      providerStatus === 429 || providerStatus === 529
        ? 'The AI service is busy. Please try again in a minute.'
        : 'The AI service is unavailable. Please try again later.',
    );
    error.status = providerStatus === 429 || providerStatus === 529 ? 503 : 502;
    throw error;
  }

  if (response.stop_reason === 'refusal') {
    const error = new Error('The AI declined this request. Please rephrase it or contact the editorial office.');
    error.status = 422;
    throw error;
  }
  if (response.stop_reason === 'max_tokens') {
    const error = new Error('The AI response was incomplete (too long). Please try again with shorter input.');
    error.status = 502;
    throw error;
  }

  const text = (response.content || [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();

  if (!text) {
    const error = new Error('The AI returned an empty response');
    error.status = 502;
    throw error;
  }
  return text;
};

/**
 * Parse JSON from model text: strips ```json fences, then falls back to the
 * outermost {...} or [...] span. Returns null when nothing parses.
 */
export const extractJson = (text = '') => {
  const trimmed = String(text).trim();
  try { return JSON.parse(trimmed); } catch { /* continue */ }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) {
    try { return JSON.parse(fencedMatch[1].trim()); } catch { /* continue */ }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try { return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)); } catch { /* continue */ }
  }

  const firstBracket = trimmed.indexOf('[');
  const lastBracket = trimmed.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    try { return JSON.parse(trimmed.slice(firstBracket, lastBracket + 1)); } catch { /* continue */ }
  }

  return null;
};

/** Ask Claude for JSON and return the parsed object; throws if the reply is not JSON. */
export const generateJson = async ({ system, prompt, maxTokens = 8000 }) => {
  const jsonSystem = [
    system,
    'Respond with valid JSON only: no markdown code fences and no commentary outside the JSON.',
  ].filter(Boolean).join('\n\n');

  const text = await generateText({ system: jsonSystem, prompt, maxTokens });
  const parsed = extractJson(text);
  if (!parsed || typeof parsed !== 'object') {
    console.warn('[anthropicClient] Could not parse JSON. Raw length:', text?.length);
    const error = new Error('AI response was not valid JSON');
    error.status = 502;
    throw error;
  }
  return parsed;
};
