// lib/providers/gemini.js — Google Gemini 2.0 Flash provider

import { AIProvider } from '../ai-provider.js';
import { buildPrompt, parseResponse } from '../categorizer.js';
import { logApiCall } from '../api-logger.js';

const DEFAULT_MODEL = 'gemini-2.0-flash';
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export class GeminiProvider extends AIProvider {
  constructor(apiKey, model = DEFAULT_MODEL) {
    super('Gemini');
    this.apiKey = apiKey;
    this.model = model;
  }

  async analyze(tabs, allCategories) {
    if (!this.apiKey) throw new Error('Gemini API key not configured');

    const hasYtMeta = tabs.some(t => t._ytMeta);
    const prompt = buildPrompt(tabs, allCategories, hasYtMeta ? true : null);
    const url = `${BASE_URL}/${this.model}:generateContent?key=${this.apiKey}`;
    const requestBody = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    };

    const start = performance.now();
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
    } catch (e) {
      await logApiCall({ provider: 'Gemini', endpoint: url.replace(this.apiKey, '***'), request: requestBody, error: e.message, durationMs: Math.round(performance.now() - start) });
      throw e;
    }

    if (!response.ok) {
      const err = await response.text();
      await logApiCall({ provider: 'Gemini', endpoint: url.replace(this.apiKey, '***'), request: requestBody, error: `HTTP ${response.status}: ${err}`, durationMs: Math.round(performance.now() - start) });
      throw new Error(`Gemini API error (${response.status}): ${err}`);
    }

    const data = await response.json();
    const durationMs = Math.round(performance.now() - start);
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;

    await logApiCall({ provider: 'Gemini', endpoint: url.replace(this.apiKey, '***'), request: requestBody, response: data, durationMs });

    if (!text) throw new Error('Gemini returned empty response');

    return parseResponse(text, tabs, allCategories);
  }

  async testConnection() {
    try {
      const url = `${BASE_URL}?key=${this.apiKey}`;
      const response = await fetch(url);
      if (!response.ok) {
        return { ok: false, model: this.model, error: `HTTP ${response.status}` };
      }
      return { ok: true, model: this.model };
    } catch (e) {
      return { ok: false, model: this.model, error: e.message };
    }
  }
}
