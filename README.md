# AI Usage Dashboard

A local dashboard for your AI coding tools. See how close you are to each plan limit, and how many tokens you have used per day, week and month.

It runs on your computer and reads the logs your tools already write. There is no account, no API key and no telemetry.

## Features

- **Limits:** percent used of each 5-hour and weekly limit, when it resets, and a forecast of whether you will hit it at your current pace.
- **Per day:** under each weekly limit, an estimate of how much of it each day used since the last reset.
- **Used so far:** tokens and model calls today, this week and this month.
- **Usage history:** a tab for each tool, charts by day, week or month, and a breakdown by model (input, output, cache read, cache write, model calls).

## Supported tools

| Tool | Usage history from | Plan limits from |
|---|---|---|
| Claude Code | `~/.claude/projects` | `claude -p /usage` |
| Codex | `~/.codex/sessions` | the same session logs (as of your last Codex session) |
| Antigravity CLI | `~/.gemini/antigravity-cli/conversations` | `agy -p /usage` |
| GitHub Copilot CLI | `~/.copilot/session-store.db` | not read |
| Gemini CLI * | `~/.gemini/tmp` | not read |
| Qwen Code * | `~/.qwen/projects` | not read |
| Grok Build * | `~/.grok/sessions` | not read |
| opencode 1.x * | `~/.local/share/opencode/opencode.db` | not read |

\* Experimental: written from each tool's source code and not yet checked against real logs. These tools appear in the dashboard only once they have usage.

You only need the tools you use. For limits, the `claude` or `agy` command must be on your `PATH` and signed in.

## Getting started

You need [Node.js](https://nodejs.org) 22.13 or newer (developed on Node 24).

```sh
git clone https://github.com/xfabo1/ai-usage-dashboard.git
cd ai-usage-dashboard
npm install
npm install -g .
```

That is the one-time setup. From then on, type this in a terminal in any folder:

```sh
ai-usage
```

Your browser opens at <http://127.0.0.1:4319>. Press Ctrl+C in the terminal to stop.

The global command points at the cloned folder, so keep the folder. After pulling updates, run `npm install` again. After changing the code yourself, run `npm run build`. If npm warns that it blocked install scripts during `npm install -g .`, you can ignore it: `npm install` has already built the app. To remove the command, run `npm uninstall -g ai-usage-dashboard`. To run without installing, use `npm start`.

The package is not published to npm yet.

## Privacy and security

- The server listens on `127.0.0.1` only and rejects requests addressed to any other host name.
- The dashboard reads token counts, model names, times and limits. It sends your data nowhere.
- It does not read your login credentials. For Claude Code and Antigravity limits it runs their own `/usage` command, and those tools contact their provider as usual.

## Limitations

- Usage history counts only what is logged on this computer. Claude Code deletes old logs (after 30 days by default), and the dashboard does not keep its own copy yet.
- Log formats and `/usage` output are not stable public interfaces, so a tool update can break a reading. Antigravity's log format is undocumented and was worked out from real data.
- Per-day limit figures are estimates: the weekly percentage is split by each day's total tokens, counting every token type equally. Use on other computers or in other apps is not logged here, so its share is spread over the logged days. The first and last day of a window can be partial.
- Forecasts assume your average pace since the limit window started.
- Grok keeps token totals per turn, so a turn that spans midnight counts on the day it ended.
- Consumer chat apps (ChatGPT, claude.ai, the Gemini app) are not covered.
- Copilot Chat in VS Code is not covered; only the Copilot command-line tool is.
- No cost estimates yet.
- The port is fixed at 4319.
- Developed and tested on Windows. macOS and Linux have not been tested.

## Project layout

```
src/cli.ts        starts the local server and opens the browser
src/sources/      one file per tool: reads its logs
src/limits.ts     reads each tool's plan limits
src/usage.ts      common record shape and daily totals
web/              React interface
```

To add a tool, add a file in `src/sources/` that returns `Usage[]`, add it to `sources` in `src/cli.ts`, and add its name and color to `TOOLS` in `web/data.ts`.

## License

[MIT](LICENSE)
