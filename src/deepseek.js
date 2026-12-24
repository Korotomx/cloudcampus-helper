import fs from 'node:fs';
import { buildPrompt } from './answer.js';
import { emitActivity } from './activityLog.js';

export function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};

  const values = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
    values[key] = value;
  }
  return values;
}

export function createDeepSeekPrimary({
  apiKey,
  model = 'deepseek-chat',
  baseUrl = 'https://api.deepseek.com',
} = {}) {
  return async ({ question, context }) => {
    const key = apiKey ?? process.env.DEEPSEEK_API_KEY;
    if (!key) throw new Error('DEEPSEEK_API_KEY is not set');

    const label = question?.prompt?.slice(0, 48) || question?.id || 'question';
    emitActivity({
      type: 'model.start',
      source: 'deepseek',
      message: `主答：${label}`,
      data: { provider: 'deepseek', model, questionId: question?.id ?? null, mode: 'primary' },
    });

    try {
      const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content: 'You are a careful course assistant. Return only valid JSON.',
            },
            { role: 'user', content: buildPrompt(question, context) },
          ],
        }),
      });

      if (!response.ok) {
        throw new Error(`DeepSeek HTTP ${response.status}: ${await response.text()}`);
      }

      const data = await response.json();
      const parsed = JSON.parse(data.choices?.[0]?.message?.content ?? '{}');
      emitActivity({
        type: 'model.done',
        source: 'deepseek',
        message: `主答完成：${label}`,
        data: { provider: 'deepseek', model, questionId: question?.id ?? null, mode: 'primary' },
      });
      return parsed;
    } catch (error) {
      emitActivity({
        type: 'model.error',
        source: 'deepseek',
        message: error.message,
        data: { provider: 'deepseek', model, questionId: question?.id ?? null, mode: 'primary' },
      });
      throw error;
    }
  };
}
