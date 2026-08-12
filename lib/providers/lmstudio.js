// lib/providers/lmstudio.js — Local LM Studio provider (OpenAI-compatible)

import { AIProvider } from '../ai-provider.js';
import { buildPrompt, parseResponse } from '../categorizer.js';
import { logApiCall } from '../api-logger.js';

const DEFAULT_ENDPOINT = 'http://192.168.77.1:1234';

export class LMStudioProvider extends AIProvider {
  constructor(endpoint = DEFAULT_ENDPOINT, model = '') {
    super('LM Studio');
    this.endpoint = endpoint.replace(/\/+$/, '');
    this.model = model;
  }

  async analyze(tabs, allCategories) {
    const hasYtMeta = tabs.some(t => t._ytMeta);
    const prompt = buildPrompt(tabs, allCategories, hasYtMeta ? true : null);
    const url = `${this.endpoint}/v1/chat/completions`;

    const requestBody = {
      messages: [
        { role: 'system', content: 'You are a browser tab analyst. Respond only with valid JSON, no markdown.' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.2,
      max_tokens: 4096,
    };
    if (this.model) requestBody.model = this.model;

    const start = performance.now();
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
    } catch (e) {
      await logApiCall({ provider: 'LM Studio', endpoint: url, request: requestBody, error: e.message, durationMs: Math.round(performance.now() - start) });
      throw e;
    }

    if (!response.ok) {
      const err = await response.text();
      await logApiCall({ provider: 'LM Studio', endpoint: url, request: requestBody, error: `HTTP ${response.status}: ${err}`, durationMs: Math.round(performance.now() - start) });
      throw new Error(`LM Studio error (${response.status}): ${err}`);
    }

    const data = await response.json();
    const durationMs = Math.round(performance.now() - start);

    await logApiCall({ provider: 'LM Studio', endpoint: url, request: requestBody, response: data, durationMs });

    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new Error('LM Studio returned empty response');

    return parseResponse(text, tabs, allCategories);
  }

  async testConnection() {
    try {
      const url = `${this.endpoint}/v1/models`;
      const response = await fetch(url);
      if (!response.ok) {
        return { ok: false, model: this.model, error: `HTTP ${response.status}` };
      }
      const data = await response.json();
      const models = data.data?.map(m => m.id) || [];
      return { ok: true, model: this.model || models[0] || 'unknown', models };
    } catch (e) {
      return { ok: false, model: this.model, error: e.message };
    }
  }
}
