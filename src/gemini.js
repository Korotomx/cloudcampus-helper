import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPrompt } from './answer.js';
import { buildReviewPrompt } from './review.js';

function readKeyFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath, 'utf8').trim();
  if (!content) return null;
  if (content.includes('=')) {
    const line = content.split('\n').find((entry) => entry.includes('='));
    const separator = line.indexOf('=');
    return line.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
  }
  return content;
}

export function loadGeminiKey({ envFile = {} } = {}) {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  if (envFile.GEMINI_API_KEY) return envFile.GEMINI_API_KEY;

  const candidates = [
    path.join(os.homedir(), '.gemini', 'api_key'),
    path.join(os.homedir(), '.config', 'gapi', 'api_key'),
    path.join(os.homedir(), '.config', 'gemini', 'api_key'),
  ];
  for (const candidate of candidates) {
    const key = readKeyFile(candidate);
    if (key) return key;
  }
  return null;
}

export function createGeminiPrimary({ apiKey, model = 'gemini-3.5-flash-lite' } = {}) {
  return async ({ question, context }) => {
    const key = apiKey ?? loadGeminiKey();
    if (!key) throw new Error('GEMINI_API_KEY is not set');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: buildPrompt(question, context) }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Gemini HTTP ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    const text =
      data.candidates?.[0]?.content?.parts?.map((part) => part.text).join('') ?? '{}';
    return JSON.parse(text);
  };
}

export function createGeminiReviewer({ apiKey, model = 'gemini-3.5-flash-lite' } = {}) {
  return async ({ question, primaryAnswer }) => {
    const key = apiKey ?? loadGeminiKey();
    if (!key) throw new Error('GEMINI_API_KEY is not set');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: buildReviewPrompt(question, primaryAnswer) }],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Gemini HTTP ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    const text =
      data.candidates?.[0]?.content?.parts?.map((part) => part.text).join('') ?? '{}';
    return JSON.parse(text);
  };
}
