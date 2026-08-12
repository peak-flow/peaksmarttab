# SmartTabs

AI-powered Chrome tab manager. See all your open tabs, let AI categorize them by productivity, and spot doom scrolling vs actual research.

## Features

- **Tab Overview** — See all open tabs across windows in a clean list (popup for quick view, full manager page for everything)
- **AI Analysis** — Click "Analyze" to categorize each tab (Research, Work, Social Media, Entertainment, News, Shopping, Reference) with a 1-10 productivity score
- **Doom Scroll Detection** — AI flags tabs that look like aimless browsing (multiple social media tabs, random YouTube videos)
- **Duplicate Detection** — Highlights tabs with the same URL across windows
- **Bulk Actions** — Select and close multiple tabs at once, or close all tabs in a category
- **Search & Filter** — Filter tabs by category, search by title or URL
- **Multi-Provider AI** — Choose between Google Gemini (free tier) or local LM Studio

## Install

1. Clone this repo
2. Open `chrome://extensions` in Chrome/Brave
3. Enable "Developer mode"
4. Click "Load unpacked" and select the `smart-tabs/` directory
5. Open Settings (right-click icon → Options) and configure your AI provider

## AI Providers

### Gemini 2.0 Flash (Default)
- Free tier: 15 requests/min, 1M tokens/day
- Get an API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey)

### LM Studio (Local)
- Run any model locally with [LM Studio](https://lmstudio.ai)
- Default endpoint: `http://192.168.77.1:1234`
- No API key needed

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+M` / `Cmd+Shift+M` | Open full manager |

## Tech Stack

- Chrome Extension Manifest V3
- Vanilla JS (ES modules, no build tools)
- Dark theme (Catppuccin Mocha)

## License

MIT
