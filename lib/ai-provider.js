// lib/ai-provider.js — Abstract provider interface

export class AIProvider {
  constructor(name) {
    this.name = name;
  }

  /**
   * Analyze tabs and return categorization.
   * @param {Array<{id, title, url}>} tabs
   * @returns {Promise<{tabs: Array<{id, category, score, doomScroll, reason}>, summary: object}>}
   */
  async analyze(tabs) {
    throw new Error(`${this.name}: analyze() not implemented`);
  }

  /**
   * Test if the provider is reachable and configured.
   * @returns {Promise<{ok: boolean, model: string, error?: string}>}
   */
  async testConnection() {
    throw new Error(`${this.name}: testConnection() not implemented`);
  }
}
