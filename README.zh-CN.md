<h1 align="center">
  <img src="plugins/context-viewer/icon.svg" width="56" height="56" alt="" valign="middle">
  &nbsp;Context Lens
</h1>

<p align="center">
  <a href="#安装"><img src="https://img.shields.io/badge/macOS-0.3.3-087966?style=flat-square" alt="macOS app 0.3.3"></a>
  <a href="plugins/context-viewer"><img src="https://img.shields.io/badge/Codex_plugin-0.1.1-5366b5?style=flat-square" alt="Codex plugin 0.1.1"></a>
  <img src="https://img.shields.io/badge/Node.js-22.18%2B-39734f?style=flat-square" alt="Node.js 22.18+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-545d68?style=flat-square" alt="MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> · <strong>简体中文</strong></p>

<h2 align="center">看看什么占满了 Codex 的上下文</h2>

<p align="center">在 Mac 上随时看余量，或在会话里查每次请求的变化。</p>

<p align="center">
  <a href="images/native-mini.png"><img src="images/native-mini.png" width="220" alt="示例：上下文已用 59%，5 小时和 7 天额度剩余 63% 和 58%"></a>
</p>

<div align="center">

[功能预览](#功能预览) · [安装](#安装) · [使用](#使用) · [隐私与权限](#隐私与权限) · [常见问题](#常见问题) · [卸载](#更新与卸载)

</div>

**Context Lens** 从本机 Codex 记录中读取用量。你可以查看当前上下文还剩多少、哪次请求让占用突然增加，以及最近记录的额度何时重置。两种入口可单独安装，也可一起使用。当前界面为简体中文，提供中英文两份使用指南。

| 选择入口 | 适用场景 | 刷新方式 |
| --- | --- | --- |
| [macOS 小窗](#macos-小窗) | 在菜单栏查看占用，让胶囊跟随 Codex 桌面端窗口，回顾近 7 天用量 | 每 5 秒 |
| [Codex 插件](#codex-插件) | 在指定会话里查看上下文矩形树图、展开请求明细 | 默认每 10 秒，可调整 |

独立社区项目，采用 [MIT 许可证](LICENSE)，与 OpenAI 无隶属关系。下方截图均使用**模拟数据**，点击可查看大图。

## 功能预览

### 01 · 不离开对话就能看余量

从左到右，圆环表示**上下文已用比例**，后两个数字表示 **5 小时、7 天额度的剩余比例**。例如顶部胶囊表示上下文已用 59%，两项额度分别还剩 63% 和 58%。点击展开，切到「近 7 天」后选中任意一天，可查看输入、输出、缓存命中率和请求数。

<p align="center">
  <a href="images/native-overview.png"><img src="images/native-overview.png" width="44%" alt="原生小窗中的上下文余量和重置时间"></a>
  <a href="images/native-week.png"><img src="images/native-week.png" width="44%" alt="七天输入输出用量和所选日期明细"></a>
</p>

### 02 · 找到用量突然上升的那次请求

打开插件的「上下文」，对比工具、对话、系统指令、规则和技能目录的占用。切到「请求」，展开某一行查看输入、输出、缓存输入、推理和上下文变化。趋势图展示最近 40 次请求，明细最多保留 200 条。

<p align="center">
  <a href="images/overview.png"><img src="images/overview.png" width="31%" alt="插件总览和额度"></a>
  <a href="images/context.png"><img src="images/context.png" width="31%" alt="上下文矩形树图及规则排行"></a>
  <a href="images/requests.png"><img src="images/requests.png" width="31%" alt="请求走势和压缩前后对比"></a>
</p>

### 03 · 读懂压缩前后的变化

趋势图突然下降时，可以先查压缩记录。左侧数值是压缩前最后一次读数，右侧取压缩后第一条有用量的请求，可能已经包含新输入。一次提问也可能触发多次请求。

## 安装

在 GitHub 选择 **Code → Download ZIP**，完整解压，或直接克隆仓库。打开终端，进入包含 `package.json`、`desktop/` 和 `plugins/` 的目录。保留隐藏文件。运行时无需安装第三方依赖。

建议使用 **Node.js 22.18 及以上的 22.x 版本，或 Node.js 24 LTS**。TypeScript 入口由 Node 直接运行。查看真实用量需要本地 Codex 会话记录。

<details>
<summary><strong>先试用离线演示，无需安装插件</strong></summary>

```sh
node --version
node preview.ts
open context-lens-demo.html
```

其他平台可以直接用浏览器打开生成的 HTML 文件。演示使用模拟数据，无需登录 Codex 或打开真实会话。已有同名文件时不会覆盖，可执行 `node preview.ts my-demo.html` 换一个文件名。

</details>

### macOS 小窗

需要 macOS 15 或更高版本、**Codex 桌面端**（Codex app，`com.openai.codex`）以及配备 macOS 15 或更新版 SDK 的 Xcode 16 或更新版本，也可以使用对应的命令行工具。编译用的 SDK 和运行系统都达到 macOS 26 时，小窗使用系统玻璃材质。其他受支持的组合使用原生模糊材质。

```sh
node --version
xcrun --sdk macosx --show-sdk-version
bash desktop/build.sh
open -g "build/Context Lens.app"
```

1. 在菜单栏找到仪表图标。切回 Codex 桌面端，查看窗口附近的胶囊。
2. 要让胶囊跟随窗口，请在 **系统设置 → 隐私与安全性 → 辅助功能** 中开启 **Context Lens**。列表里找不到时，点 **+** 选择刚构建的应用。跳过授权仍可按屏幕定位。
3. 回到 Codex 桌面端，点击胶囊展开。首次读取可能需要几秒钟，无需每次发送 `@` 消息。

脚本按本机架构构建并使用本地临时签名。当前提供源码构建方式，未经 Developer ID 签名和 Apple 公证。建议固定应用存放位置，移动或重新构建后可能需要再次授权。

### Codex 插件

需要支持 `codex plugin` 命令的 Codex CLI、能显示[插件面板](https://developers.openai.com/plugins/build/extensions)的桌面端，以及桌面端可以找到的兼容 `node` 程序。请保留 `.agents/plugins/marketplace.json` 和插件目录下的 `.codex-plugin/`、`.mcp.json`。

```sh
codex --version
codex plugin marketplace add "$PWD"
codex plugin add context-viewer@context-lens-local
codex plugin list -m context-lens-local --json
```

确认结果包含 `"installed": true` 和 `"enabled": true`。完全退出并重新打开桌面端，进入本地 Codex 会话，输入 `@`，选择 **Context Lens**，发送「打开当前会话面板」。若客户端支持会话侧栏入口，也可在右侧面板选择 **+ → Context Lens**。显示位置由客户端决定。

安装会登记[本地插件源](https://developers.openai.com/codex/plugins/build/)，并更新 Codex 配置与插件缓存。请保留源码目录以便更新。如果设备由组织管理，请遵循本地插件使用政策。

## 使用

| 操作 | 效果 |
| --- | --- |
| 点击、拖动胶囊 | 点击展开或收起，拖动后松手可吸附到窗口左侧或右侧。窄窗时自动避开标题栏。 |
| 最近发送 | 默认跟随最近发送消息的桌面会话。只浏览历史对话或后台继续输出通常不会切换。旧日志缺少触发来源时可能判断不准。 |
| 会话菜单与图钉 | 选择会话并固定，再点图钉恢复跟随。窗口位置和当前统计的会话分别控制。 |
| 小窗右上角的刷新按钮 | 立即检查本地记录，显示「已刷新」或「暂无新数据」。「最后检查」记录成功读取的时间，「最近请求」记录会话用量更新时间。额度到期后，需等 Codex 的新请求写入快照。 |
| 近 7 天 | 点击柱状图查看单日详情。范围为今天和之前六个本机自然日。仅统计 Codex 桌面端会话，不包含 Codex CLI 会话。 |
| 菜单栏「登录时启动」 | 默认关闭。开启后，登录 macOS 时自动启动小窗。如需批准，请在「系统设置 → 通用 → 登录项与扩展」中允许。切回 Codex 时显示，切换到其他应用时默认隐藏。下次启动会恢复吸附方向、垂直偏移和展开或收起状态。 |
| × 和菜单栏 | 点 × 隐藏，点菜单栏「显示小窗」可恢复。「移回窗口右上角」可重置位置，也可勾选「切换应用时仍显示」。退出应用后停止刷新。 |
| 插件的「设置」 | 可切换主题、调整刷新间隔和提醒阈值。默认提醒阈值为 80%。顶部可暂停或手动刷新。设置只在本次面板打开期间保留。 |

### 怎样理解数字

- **上下文**用最近一次请求的 `total_tokens` 除以日志记录的 `model_context_window`。80% 是小窗的提醒阈值，实际压缩时机由 Codex 决定。
- **额度**在 macOS 小窗中取本机同账号、同用户的桌面主会话里最新的主账户快照，沿用下方七天统计的会话上限。固定会话后，上下文和请求仍跟随固定项。倒计时每 5 秒更新，电脑唤醒时立即检查。已到重置时间的额度显示「—」，直到 Codex 写入新快照。插件侧栏仍只读当前会话。
- **缓存命中率**用缓存输入除以总输入。输入已包含缓存，输出已包含推理。首字延迟和耗时取最近一个已完成的轮次。
- **分类占用**先用可见文本的 UTF-8 字节数除以 3.5 粗估，必要时按比例缩小，剩余差额归入未归类。技能目录只估算目录文字，执行开销可能计入工具或对话。同名条目也可能来自目录重发。
- **七天统计**最多选取本机同账号、同用户的 128 个未归档桌面主会话，优先固定项及最近更新的会话。身份缺失时只显示用于确定账号的那条会话。首次分批读取或日志不可用时可能只有部分数据。缺少累计值时，连续完全相同的用量记录可能合并。

这些数据适合排查用量变化，不能据此确认账单或某个插件的精确消耗。

## 隐私与权限

Context Lens 读取 `$CODEX_HOME` 下的本地会话索引和日志，默认目录为 `~/.codex`。原生小窗通过进程管道读取统计，不请求模型、不监听网络端口。登录自启可按需开启。插件使用本地标准输入输出通信。在聊天中调用插件时，宿主会收到用量摘要。分享截图或反馈问题前，请阅读[数据处理与私密报告说明](SECURITY.md#简体中文)。

**辅助功能权限可选，系统授予的权限范围较广。** 小窗仅获取当前 Codex 桌面端窗口引用、位置、尺寸和最小化状态，监听窗口变化。不会通过辅助功能读取消息、模拟输入或控制 Codex 桌面端。可随时在系统设置中撤销授权。

## 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 菜单栏没有数字 | 在本地 Codex 会话中发送消息并等待一次请求完成。仅云端可见的会话没有可读的本地日志。 |
| 统计服务未启动 | 先查 `node -v`。退出小窗后，可按下方示例指定 Node.js 路径重新启动。 |
| 胶囊显示了其他会话 | 在会话菜单中手动选择。更换账号后，请退出并重新打开 Context Lens。 |
| 找不到插件或会话 | 检查上方的安装状态并重启宿主。若宿主未提供会话 ID，可在面板输入完整 UUID。宿主给出的有效 ID 优先。 |
| 提示历史不完整 | 读取器会等待未写完的行，提示格式有误的记录，只拼接能够核实的同一会话历史。单行超过 32 MiB 时会停止分析。客户端更新也可能改变日志格式。 |

小窗依次检查 `NODE_BIN`（可执行文件的绝对路径）、Volta（`~/.volta/bin/node`）、mise（`~/.local/share/mise/shims/node`）、asdf（`~/.asdf/shims/node`）、fnm（`~/.fnm/current/bin/node`）、NVM（`~/.nvm/versions/node/*/bin/node`，从新到旧）、`/opt/homebrew/bin/node` 和 `/usr/local/bin/node`。小窗逐个执行 `-v`，缓存首个版本达到 22.18.0 的可执行文件路径。Finder 可能无法读取终端环境变量。退出小窗后，可以在仓库根目录运行以下命令指定路径。

```sh
open -g --env "NODE_BIN=$(node -p 'process.execPath')" "build/Context Lens.app"
```

## 更新与卸载

**Mac 小窗。** 先从菜单栏退出。构建脚本不会覆盖已有应用，测试新版时请指定新路径。

```sh
bash desktop/build.sh "$PWD/build/Context Lens Next.app"
open -g "build/Context Lens Next.app"
```

卸载时，退出后将对应的应用移至废纸篓，并在系统设置中撤销辅助功能权限。Codex 会话和插件会保留。

**插件。** 原位更新源码后，重新执行 `codex plugin add context-viewer@context-lens-local` 并重启宿主。如需卸载，移走源码目录前先移除插件和本地插件源。

```sh
codex plugin remove context-viewer@context-lens-local
codex plugin marketplace remove context-lens-local
```

## 开发与验证

运行 `npm test` 执行使用合成会话的 Node 测试。在 macOS 上还可运行窗口布局、构建与统计服务测试。统计服务测试会等待实际的 15 秒超时。

```sh
mkdir -p build
swiftc desktop/Model.swift test/PlacementTests.swift -o build/PlacementTests
build/PlacementTests
bash test/build.sh
swiftc -D LENS_TESTS desktop/{Model,Follow,Panel,Views,main}.swift test/DesktopTests.swift -o build/DesktopTests
build/DesktopTests
```

已在 Intel Mac、Node.js 22.19.0 和 Codex CLI 0.174.0 环境验证。Apple Silicon 和其他操作系统尚未独立验证。欢迎使用模拟数据贡献测试，修改解析逻辑时请一并附上回归样例。

[MIT 许可证](LICENSE) · [安全说明](SECURITY.md#简体中文) · [English](README.md)
