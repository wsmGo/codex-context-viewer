# Security and privacy

[English](#english) · [简体中文](#简体中文)

## English

### What Context Lens reads

By default the tools look under `~/.codex`. A process with `CODEX_HOME` set uses that directory instead.

| Local source | Purpose |
| --- | --- |
| `state_<version>.sqlite` | The reader opens the regular file with the highest version number in read-only mode to find the thread and its log. The native app also uses account and user identifiers to limit its session list and weekly totals. |
| `sessions/YYYY/MM/DD/rollout-*.jsonl` | In-memory parsing of usage, timing, quota snapshots and message or tool text for size estimates. If the index has no matching record, the plugin can look up that thread's log by date and ID. |
| macOS Accessibility | Optional window tracking. Context Lens checks the position, size and minimized state of the Codex app window (`com.openai.codex`) and observes changes. It does not use this permission to read the conversation or send input. |

The app and plugin do not modify the session logs or read the login credential file. They do not run a network listener or send telemetry. The macOS app polls even when its panel is hidden. Quit from the menu bar to stop it. It stores the window's docked side, vertical offset, expanded state and whether it has shown the permission prompt in local preferences.

Open at login is off by default. The menu bar switch or the explicit launch argument `--enable-login-item` registers the app with macOS for the current user. Turn it off from the same menu or in System Settings. No separate startup agent is installed.

### What can be visible

The native app displays thread names and local statistics. The plugin communicates with its host using MCP over stdio. The chat entry returns a summary of context use and available quota snapshots, with the thread ID in host metadata. The panel receives additional data including the thread ID, model, AGENTS.md section headings (up to 40 characters) and skill labels and per-request counts. A normal chat message can still use the host's model. The monitor does not independently call a model.

Review screenshots before sharing them. Do not post session files, databases, access tokens, internal project names, prompts, or unredacted command output. Use `node preview.ts` to demonstrate UI issues with synthetic data.

### Report a concern

Use **Security → Report a vulnerability** on GitHub if available. Otherwise open an issue asking for a private contact without disclosing the vulnerability. Include the affected component and version, platform, reproduction using synthetic data, and the expected and observed behavior in the private report. [GitHub reporting guide](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

## 简体中文

### 读取范围

默认读取 `~/.codex`。如果进程设置了 `CODEX_HOME`，则使用对应目录。

| 本地来源 | 用途 |
| --- | --- |
| `state_<version>.sqlite` | 选择版本号最高的普通文件，只读查询会话及其日志位置。原生小窗还会用账号和用户标识限定会话列表及七天汇总范围。 |
| `sessions/YYYY/MM/DD/rollout-*.jsonl` | 在内存中解析用量、耗时和额度快照，并读取消息与工具文本以估算占用。索引没有对应记录时，插件可按日期和会话 ID 查找该会话的日志。 |
| macOS 辅助功能 | 可选的窗口跟随权限。小窗查询 Codex 桌面端（`com.openai.codex`）的窗口位置、尺寸、最小化状态并监听变化，不通过该权限读取会话或模拟输入。 |

小窗和插件不修改会话日志、不读取登录凭据文件、不监听网络端口、不发送遥测数据。隐藏小窗后统计仍会刷新，从菜单栏退出可停止运行。应用在本机偏好设置中保存吸附方向、垂直偏移、展开状态和是否已显示过权限提示。

登录自启默认关闭。通过菜单栏开启或显式传入启动参数 `--enable-login-item` 时，应用会注册为当前用户的 macOS 登录项。可在同一菜单或系统设置中关闭，不安装额外启动服务。

### 可能展示的信息

小窗会显示本机会话名称和用量。插件通过标准输入输出与宿主进行 MCP 通信。聊天入口向宿主返回上下文和额度快照摘要，宿主元数据中包含会话 ID。面板还会收到会话 ID、模型、AGENTS.md 二级标题（最多 40 个字符）和技能名称、单次请求统计等信息。正常向宿主发送消息仍可能消耗模型额度。监控程序本身不发起模型请求。

分享截图前请检查画面。请勿公开会话文件、数据库、访问令牌、内部项目名、提示词或未脱敏的命令输出。复现界面问题可以使用 `node preview.ts` 生成模拟数据演示。

### 私密报告问题

如果仓库已启用 GitHub 私密报告，请使用 **Security → Report a vulnerability**。若没有该入口，请先在 Issue 中询问私密联系方式，不要公开漏洞细节。私下报告时请提供受影响的组件及版本、运行平台、使用模拟数据的复现步骤、预期行为和实际现象。[GitHub 报告指南](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)
