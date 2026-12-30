<h1 align="center">
  <img src="plugins/context-viewer/icon.svg" width="56" height="56" alt="" valign="middle">
  &nbsp;Context Lens
</h1>

<p align="center">
  <a href="#installation"><img src="https://img.shields.io/badge/macOS-0.3.3-087966?style=flat-square" alt="macOS app 0.3.3"></a>
  <a href="plugins/context-viewer"><img src="https://img.shields.io/badge/Codex_plugin-0.1.1-5366b5?style=flat-square" alt="Codex plugin 0.1.1"></a>
  <img src="https://img.shields.io/badge/Node.js-22.18%2B-39734f?style=flat-square" alt="Node.js 22.18+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-545d68?style=flat-square" alt="MIT"></a>
</p>

<p align="center"><strong>English</strong> · <a href="README.zh-CN.md">简体中文</a></p>

<h2 align="center">See what fills your Codex context window</h2>

<p align="center">Keep a small meter beside your chat or inspect individual requests in a Codex panel.</p>

<p align="center">
  <a href="images/native-mini.png"><img src="images/native-mini.png" width="220" alt="Example with 59% context used and 63% and 58% quota left"></a>
</p>

<div align="center">

[Tour](#feature-tour) · [Install](#installation) · [Usage](#usage) · [Privacy](#privacy-and-permissions) · [FAQ](#troubleshooting) · [Uninstall](#update-and-uninstall)

</div>

**Context Lens** reads local Codex records to show how much context you have left, what changed between requests, and when your quota may reset. Choose either interface or use both. The current UI is in Simplified Chinese. Both guides cover the same release.

| Choose | Best for | Refresh |
| --- | --- | --- |
| [macOS app](#macos-app) | A menu bar meter, a capsule that follows the Codex app window, and seven days of local usage | Every 5 seconds |
| [Codex plugin](#codex-plugin) | A panel for one thread, a context treemap, and expandable request details | Every 10 seconds by default, adjustable |

Independent community project under the [MIT license](LICENSE). Unaffiliated with OpenAI. All screenshots use **simulated data**. Click any screenshot to enlarge it.

## Feature tour

### 01 · Check your headroom without leaving the chat

Read the capsule from left to right. The ring shows **context used**. The next two values show **quota remaining** for the 5-hour and 7-day windows. Click to expand, then select a day to see inputs, outputs, cache hits, and request counts.

<p align="center">
  <a href="images/native-overview.png"><img src="images/native-overview.png" width="44%" alt="Context headroom and quota reset times in the native app"></a>
  <a href="images/native-week.png"><img src="images/native-week.png" width="44%" alt="Daily input and output with a seven-day breakdown"></a>
</p>

### 02 · Find the request where usage jumped

In the plugin, open **上下文** (Context) to compare tools, conversation, instructions, rules, and the skill catalog. Switch to **请求** (Requests) and expand a row to inspect input, output, cached input, reasoning, and the change from the previous request. The chart shows up to 40 requests and the list retains up to 200.

<p align="center">
  <a href="images/overview.png"><img src="images/overview.png" width="31%" alt="Plugin overview with quota snapshots"></a>
  <a href="images/context.png"><img src="images/context.png" width="31%" alt="Context treemap and rule sizes"></a>
  <a href="images/requests.png"><img src="images/requests.png" width="31%" alt="Request timeline and compaction history"></a>
</p>

### 03 · Tell a compaction from a change in workload

A steep drop can follow context compaction. Compare the last reading before compaction with the first recorded request after it. That next request can already include new input. A single user message can produce multiple requests.

## Installation

Download **Code → Download ZIP** on GitHub and extract the entire archive, or clone the repository. In Terminal, change to the directory containing `package.json`, `desktop/`, and `plugins/`. Keep the hidden files. There are no third-party runtime packages to install.

Use **Node.js 22.18 or later in the 22.x line, or Node.js 24 LTS**. The TypeScript entry points run directly in Node. Both interfaces need local Codex data for real usage.

<details>
<summary><strong>Try the plugin UI offline with sample data</strong></summary>

```sh
node --version
node preview.ts
open context-lens-demo.html
```

On other platforms, open the generated HTML file in a browser. This preview requires neither a Codex login nor a live thread. It does not overwrite an existing file. To choose another name, run `node preview.ts my-demo.html`.

</details>

### macOS app

Requires macOS 15 or later and the **Codex app** (`com.openai.codex`). Use Xcode 16+ or equivalent Command Line Tools with the macOS 15 SDK or later. The window uses system glass when both the build SDK and the runtime are macOS 26 or newer. Other supported combinations use native blur.

```sh
node --version
xcrun --sdk macosx --show-sdk-version
bash desktop/build.sh
open -g "build/Context Lens.app"
```

1. Look for the gauge in the menu bar. Bring the Codex app to the foreground to see the capsule.
2. To attach it to the window, enable **Context Lens** in **System Settings → Privacy & Security → Accessibility**. If missing, use **+** to select the app you just built. You can skip this step and use screen positioning.
3. Return to the Codex app and click the capsule. The first reading may take a few seconds. No `@` mention is needed.

The script builds for your Mac's architecture and signs locally with an ad hoc signature. This is a source build without Developer ID signing or notarization. Keep the app at a stable path. Moving or rebuilding it may require granting access again.

### Codex plugin

Requires a Codex CLI with `codex plugin` support and a desktop host that can display [plugin panels](https://developers.openai.com/plugins/build/extensions). The host must be able to find a compatible `node` executable. Keep `.agents/plugins/marketplace.json` and the plugin's `.codex-plugin/` and `.mcp.json` intact.

```sh
codex --version
codex plugin marketplace add "$PWD"
codex plugin add context-viewer@context-lens-local
codex plugin list -m context-lens-local --json
```

Check for `"installed": true` and `"enabled": true`. Fully quit and reopen the desktop app. In a local Codex thread, type `@`, select **Context Lens**, and ask it to open the panel. If the host offers a thread panel, use **+ → Context Lens** there. Placement depends on the host.

This registers a [local marketplace](https://developers.openai.com/codex/plugins/build/) and updates Codex configuration and plugin cache. Keep the source folder in place. Follow your organization's policy for local plugins.

## Usage

| Control | What it does |
| --- | --- |
| Capsule | Click to expand or collapse. Drag and release to dock on either side. Narrow windows place it below the title bar. |
| **最近发送** · Latest sent | Follows the last desktop thread you sent a message to. Browsing an old thread or receiving background output normally leaves the selection unchanged. Older logs may lack trigger information. |
| Session menu and pin | Select a thread to pin it. Click the pin again to resume following. Window position and thread selection are independent. |
| Refresh in the macOS app | Check local records now. **已刷新** means the data changed and **暂无新数据** means it stayed the same. **最后检查** shows the last successful check. **最近请求** shows the last usage record. After a quota reset, the app waits for a new Codex request to record a snapshot. |
| **近 7 天** · Last 7 days | Select a bar for daily totals. Totals cover today and the previous six local calendar days. Only Codex app sessions count. Codex CLI sessions are excluded. |
| **登录时启动** · Open at login | Off by default. Enable it in the menu bar to start Context Lens when you sign in to macOS. If prompted, approve it in System Settings → General → Login Items. The window appears when Codex is in front and hides when you switch apps. It restores its docked side, vertical offset, and expanded or collapsed state. |
| **×** and menu bar | Hide the window. Choose **显示小窗** to restore it or **移回窗口右上角** to reset its position. **切换应用时仍显示** keeps it visible outside the Codex app. Quit to stop polling. |
| Plugin **设置** · Settings | Change theme, refresh interval, or warning threshold. The default warning is 80%. Pause or refresh from the header. Settings last until the panel closes. |

### Reading the numbers

- **Context** uses the latest request's `total_tokens` divided by the reported `model_context_window`. An 80% warning does not predict when Codex will compact.
- **Quota** in the macOS app uses the latest primary quota snapshot across local desktop threads for the same account and user, subject to the weekly thread limit below. Context and requests still follow the pinned thread. The app checks countdowns every 5 seconds and on wake. After a reset, the expired value shows a dash until Codex records a new snapshot. The plugin panel reads only its current thread.
- **Cache hit rate** is cached input divided by total input. Input includes cached tokens. Output includes reasoning tokens. First-token latency and duration come from the last completed turn.
- **Category sizes** are estimates from visible UTF-8 bytes divided by 3.5, scaled down if necessary. The remaining difference is unclassified. A skill entry measures catalog text. Its execution can appear under tools or conversation. Repeated entries may be catalog updates.
- **Weekly coverage** includes up to 128 unarchived desktop user threads for the same account and user, prioritizing pinned and recently updated threads. Missing identity data limits the app to its starting thread. Initial batches and unreadable logs can yield partial totals. Identical consecutive usage records may merge when cumulative counts are missing.

These readings help diagnose usage. They cannot establish charges or exact token costs per plugin.

## Privacy and permissions

Context Lens reads the local session index and logs under `$CODEX_HOME`, normally `~/.codex`. The native worker communicates over pipes. It makes no model requests and opens no network listener. Login launch is optional. The plugin uses local stdio. Invoking it in chat shares a usage summary with the host. See [data handling and private reporting](SECURITY.md) before sharing screenshots or reporting a bug.

**Accessibility is optional and broad.** The window follower only queries the active Codex app window, its position, size, and minimized state, and listens for window changes. It does not use Accessibility to read messages, type, or control the Codex app. You can revoke access in System Settings.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No gauge data | Send a message in a local Codex thread and wait for a completed request. Cloud-only threads have no local log to inspect. |
| App cannot start the worker | Check `node -v`. Quit the app before retrying with an explicit Node.js path as shown below. |
| Capsule follows the wrong chat | Choose the thread manually. After changing accounts, quit and reopen Context Lens. |
| Missing plugin or thread | Check the install status above and restart the host. If no thread ID is supplied, enter the full UUID in the panel. A valid host ID takes priority. |
| Partial history | The reader waits for unfinished lines and flags malformed records. It only joins verifiable history from the same thread. A line larger than 32 MiB stops analysis. Local log formats may change. |

The macOS app checks `NODE_BIN` (absolute path), Volta (`~/.volta/bin/node`), mise (`~/.local/share/mise/shims/node`), asdf (`~/.asdf/shims/node`), fnm (`~/.fnm/current/bin/node`), NVM (`~/.nvm/versions/node/*/bin/node`, newest first), `/opt/homebrew/bin/node` and `/usr/local/bin/node` in order. It runs `-v` and caches the first executable reporting version 22.18.0 or later. Finder may not inherit shell variables. To pass the path directly, run this from the repository root after quitting Context Lens.

```sh
open -g --env "NODE_BIN=$(node -p 'process.execPath')" "build/Context Lens.app"
```

## Update and uninstall

**Mac app.** Quit from the menu bar. The builder refuses to overwrite an existing app. To keep the old copy while testing an update, use a new output path.

```sh
bash desktop/build.sh "$PWD/build/Context Lens Next.app"
open -g "build/Context Lens Next.app"
```

To uninstall, quit, move the app to Trash and revoke its Accessibility permission. This leaves Codex sessions and the plugin intact.

**Plugin.** After updating the source in place, run `codex plugin add context-viewer@context-lens-local` again and restart the host. To remove the plugin and its local marketplace, run the following before moving the source folder.

```sh
codex plugin remove context-viewer@context-lens-local
codex plugin marketplace remove context-lens-local
```

## Development

Run the Node tests with `npm test`. They use synthetic sessions. On macOS, also run the layout, build and worker checks. The worker test waits for a real 15-second timeout.

```sh
mkdir -p build
swiftc desktop/Model.swift test/PlacementTests.swift -o build/PlacementTests
build/PlacementTests
bash test/build.sh
swiftc -D LENS_TESTS desktop/{Model,Follow,Panel,Views,main}.swift test/DesktopTests.swift -o build/DesktopTests
build/DesktopTests
```

Tested on an Intel Mac with Node.js 22.19.0 and Codex CLI 0.174.0. Apple Silicon and other operating systems have not been independently verified. When contributing, use synthetic fixtures and include a regression test for changes to the parser.

[MIT license](LICENSE) · [Security](SECURITY.md) · [简体中文](README.zh-CN.md)
