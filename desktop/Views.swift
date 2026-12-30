import SwiftUI

enum LensAction {
    case toggle, hide, refresh, access
    case select(String?)
    case dock(Bool)
    case reset
}
enum Page: String, CaseIterable {
    case overview = "总览"
    case week = "近 7 天"
    case context = "上下文"
    case requests = "请求"
}

@MainActor final class LensState: ObservableObject {
    enum Refresh: String {
        case idle = ""
        case reading = "刷新中…"
        case updated = "已刷新"
        case unchanged = "暂无新数据"
    }
    @Published var snapshot: Snapshot?
    @Published var error: String?
    @Published var refresh = Refresh.idle
    @Published var lastChecked: Date?
    @Published var quotaTimeMs = Date.now.timeIntervalSince1970 * 1000
    @Published var trusted = false
    @Published var expanded = false
    @Published var page = Page.overview
    var action: (LensAction) -> Void = { _ in }
}

private enum Theme {
    static let accent = Color(nsColor: .systemTeal)
    static let secondary = Color(nsColor: .systemIndigo)
    static let track = Color.primary.opacity(0.09)
    static let inset: CGFloat = 16
    static let gap: CGFloat = 13
    static let caption = Font.caption
    static let number = Font.system(.body, design: .rounded).weight(.semibold)
    static let composition: [String: (String, Color)] = [
        "tools": ("工具调用与返回", .blue), "conversation": ("对话", .teal),
        "instructions": ("系统与开发指令", .purple), "agents": ("AGENTS.md", .orange),
        "skills": ("技能目录", .pink), "other": ("未归类", .gray),
    ]
}

private func number(_ value: Int?) -> String { value?.formatted() ?? "—" }
private func pct(_ value: Double?, _ decimals: Int = 0) -> String {
    guard let value else { return "—" }
    return value.formatted(.number.precision(.fractionLength(0...decimals))) + "%"
}
private func stamp(_ value: Double?) -> String {
    guard let value else { return "—" }
    return Date(timeIntervalSince1970: value / 1000).formatted(.dateTime.month(.twoDigits).day().hour().minute())
}
private func duration(_ value: Int?) -> String {
    guard let value else { return "—" }
    return value < 1000 ? "\(value) ms" : String(format: "%.1f 秒", Double(value) / 1000)
}
func resetLabel(_ quota: Report.Limit?, at timeMs: Double) -> String {
    guard let quota else { return "未记录额度" }
    guard let reset = quota.reset else { return "重置时间未知" }
    let minutes = Int(ceil((reset - timeMs) / 60_000))
    if minutes <= 0 { return "等待 Codex 新请求更新额度" }
    let left =
        minutes > 1440
        ? "\(minutes/1440) 天 \(minutes%1440/60) 小时"
        : minutes >= 60 ? "\(minutes/60) 小时 \(minutes%60) 分钟" : "\(minutes) 分钟"
    return left + "后重置 · " + stamp(reset)
}

private struct Ring: View {
    let value: Double?
    var body: some View {
        ZStack {
            Circle().stroke(Theme.track, lineWidth: 3)
            Circle().trim(from: 0, to: min(1, max(0, (value ?? 0) / 100)))
                .stroke(
                    (value ?? 0) >= 80 ? Color.orange : Theme.accent,
                    style: StrokeStyle(lineWidth: 3, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
        }.accessibilityHidden(true)
    }
}

struct LensCapsule: View {
    @ObservedObject var state: LensState
    @State private var hover = false
    var body: some View {
        let report = state.snapshot?.report
        let now = state.quotaTimeMs
        Button {
            state.action(.toggle)
        } label: {
            HStack(spacing: 6) {
                Ring(value: report?.percent).frame(width: 14, height: 14)
                Text(pct(report?.percent)).font(Theme.number)
                Divider().frame(height: 12)
                ForEach([300, 10080], id: \.self) { period in
                    let left = report?.quota(period)?.remaining(at: now)
                    HStack(spacing: 3) {
                        Text(period == 300 ? "5h" : "7d").foregroundStyle(.secondary).font(.caption)
                        Text(pct(left)).foregroundStyle((left ?? 100) < 15 ? Color.orange : .primary).font(
                            .callout.weight(.medium))
                    }
                }
                Image(
                    systemName: state.error != nil
                        ? "exclamationmark.triangle.fill"
                        : !state.trusted ? "link.badge.plus" : state.expanded ? "chevron.up" : "chevron.down"
                )
                .font(.caption2.bold()).foregroundStyle(.secondary)
            }.monospacedDigit().lineLimit(1).minimumScaleFactor(0.8)
                .padding(.horizontal, 9).frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Capsule().fill(Color.primary.opacity(hover ? 0.08 : 0)))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).onHover { hover = $0 }
        .help("上下文占用 \(pct(report?.percent,1)) · 5 小时与 7 天剩余额度\n点按展开或收起，拖动吸附到窗口边缘")
        .accessibilityLabel(
            "上下文占用 \(pct(report?.percent))，5 小时剩余 \(pct(report?.quota(300)?.remaining(at: now)))，7 天剩余 \(pct(report?.quota(10080)?.remaining(at: now)))"
        )
        .contextMenu {
            Button("吸附左侧") { state.action(.dock(true)) }
            Button("移回右上角") { state.action(.reset) }
            Button("隐藏小窗") { state.action(.hide) }
        }
    }
}

private struct IconButton: View {
    let symbol: String
    let title: String
    let action: () -> Void
    @State private var hovered = false
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 13, weight: .medium))
                .frame(width: 25, height: 25).background(Circle().fill(hovered ? Theme.track : .clear))
                .contentShape(Circle())
        }.buttonStyle(.plain).onHover { hovered = $0 }.help(title).accessibilityLabel(title)
    }
}

private struct Metric: View {
    let name: String
    let value: String
    init(_ name: String, _ value: String) {
        self.name = name
        self.value = value
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(name).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.system(.title3, design: .rounded).weight(.medium)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.7)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct GaugeBar: View {
    let value: Double?
    let tint: Color
    var body: some View {
        GeometryReader { geo in
            Capsule().fill(Theme.track).overlay(alignment: .leading) {
                Capsule().fill(tint).frame(width: geo.size.width * min(1, max(0, (value ?? 0) / 100)))
            }
        }.frame(height: 6)
    }
}

private struct Overview: View {
    let report: Report
    let quotaTimeMs: Double
    var body: some View {
        VStack(alignment: .leading, spacing: Theme.gap) {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text("上下文占用").font(.headline)
                    Text(pct(report.percent, 1)).font(.system(size: 32, weight: .semibold, design: .rounded))
                        .monospacedDigit().contentTransition(.numericText())
                    Text("\(number(report.used)) / \(number(report.window)) tokens").font(.callout)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 6) {
                    Text(report.model ?? "模型未知").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    if let used = report.used, let cap = report.window {
                        Text("剩余 \(number(max(0,cap-used)))").font(Theme.number)
                    }
                    Text("已压缩 \(report.compactions.count) 次").font(.caption).foregroundStyle(.secondary)
                }
            }
            GaugeBar(value: report.percent, tint: (report.percent ?? 0) >= 80 ? .orange : Theme.accent)
            if let c = report.compactions.last, c.after == nil {
                Text("已压缩，等待下一次请求更新用量。").font(.caption).foregroundStyle(.orange)
            } else if (report.percent ?? 0) >= 80 {
                Text("上下文占用较高，建议先保存重要结论。").font(.caption).foregroundStyle(.orange)
            }
            Divider()
            HStack {
                Text("账户剩余额度").font(.headline)
                Spacer()
                Text("快照 " + stamp(report.limits.first?.at)).font(.caption).foregroundStyle(.secondary)
            }
            ForEach([300, 10080], id: \.self) { period in
                let quota = report.quota(period)
                let value = quota?.remaining(at: quotaTimeMs)
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(period == 300 ? "5 小时" : "7 天").frame(width: 45, alignment: .leading)
                        GaugeBar(
                            value: value,
                            tint: (value ?? 100) < 15 ? .orange : period == 300 ? Theme.accent : Theme.secondary)
                        Text(pct(value, 1)).font(Theme.number).frame(minWidth: 47, alignment: .trailing)
                    }
                    Text(resetLabel(quota, at: quotaTimeMs)).foregroundStyle(.secondary).font(.caption)
                }
            }
            Divider()
            HStack {
                Text("会话累计").font(.headline)
                Spacer()
                Text("\(report.requests.last?.index ?? 0) 次请求").font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Metric("输入 tokens", number(report.total.input))
                Metric("输出 tokens", number(report.total.output))
            }
            HStack {
                Metric("缓存命中率", pct(ratio(report.total.cached, report.total.input), 1))
                Metric("上轮首字延迟", duration(report.ttfbMs))
            }
        }
    }
}

private struct Week: View {
    let data: Snapshot
    let days: [Snapshot.Day]
    @State private var selected: String?
    var body: some View {
        let chosen = days.first { $0.date == selected } ?? days.last
        let total = days.allSatisfy { $0.tokens != nil } ? days.compactMap(\.tokens).reduce(0, +) : nil
        let peak = max(1, days.compactMap(\.tokens).max() ?? 1)
        VStack(alignment: .leading, spacing: Theme.gap) {
            Text("近 7 天 · 本机用量").font(.headline)
            Text(number(total) + " tokens").font(.system(.title, design: .rounded).bold()).minimumScaleFactor(0.7)
            HStack {
                Text("\(days.map(\.requests).reduce(0,+)) 次请求")
                Spacer()
                Label("输入", systemImage: "circle.fill").foregroundStyle(Theme.accent)
                Label("输出", systemImage: "circle.fill").foregroundStyle(Theme.secondary)
            }.font(.caption)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(days, id: \.date) { d in
                    Button {
                        selected = d.date
                    } label: {
                        VStack(spacing: 5) {
                            Text(
                                d.tokens?.formatted(
                                    .number.notation(.compactName).precision(.fractionLength(0...1))) ?? "—"
                            )
                            .lineLimit(1).minimumScaleFactor(0.65)
                            VStack(spacing: 0) {
                                Rectangle().fill(Theme.secondary).frame(
                                    height: 104 * Double(d.output ?? 0) / Double(peak))
                                Rectangle().fill(Theme.accent).frame(
                                    height: 104 * Double(d.input ?? 0) / Double(peak))
                            }.frame(width: 17).frame(minHeight: 2).background(Theme.track).clipShape(
                                RoundedRectangle(cornerRadius: 4))
                            Text(d.date.suffix(5).replacingOccurrences(of: "-", with: "/"))
                        }.frame(maxWidth: .infinity).padding(.vertical, 6)
                            .background(
                                RoundedRectangle(cornerRadius: 8).fill(
                                    chosen?.date == d.date ? Theme.track : .clear))
                    }.buttonStyle(.plain).help(d.date + " · " + number(d.tokens) + " tokens")
                }
            }.font(.caption2)
            if let d = chosen {
                Divider()
                Text(d.date).font(.headline)
                HStack {
                    Metric("输入", number(d.input))
                    Metric("输出", number(d.output))
                }
                HStack {
                    Metric("缓存命中率", pct(ratio(d.cached, d.input), 1))
                    Metric("请求次数", number(d.requests))
                }
            }
            Text("按本机自然日统计同账号未归档的桌面会话。缓存包含在输入中。").font(.caption).foregroundStyle(.secondary)
            if data.limited == true || (data.skipped ?? 0) > 0 {
                Text("部分数据尚未读全，已跳过 \(data.skipped ?? 0) 个会话。").font(.caption).foregroundStyle(.orange)
            }
        }
    }
}

private struct PairLine: View {
    let name: String
    let value: String
    init(_ name: String, value: String) {
        self.name = name
        self.value = value
    }
    var body: some View {
        HStack {
            Text(name).lineLimit(1).truncationMode(.middle).help(name)
            Spacer(minLength: 6)
            Text(value).monospacedDigit().foregroundStyle(.secondary).fixedSize()
        }
    }
}

private struct Breakdown: View {
    let report: Report
    private func ranks(_ title: String, _ rows: [Report.Rank]) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Divider()
            Text(title).font(.headline)
            if rows.isEmpty { Text("暂无可识别的记录").foregroundStyle(.secondary) }
            ForEach(rows.indices, id: \.self) { i in
                PairLine(rows[i].name, value: number(rows[i].tokens)).monospacedDigit()
            }
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: Theme.gap) {
            Text("上下文构成 · 估算 tokens").font(.headline)
            ForEach(report.parts.filter { $0.tokens > 0 }, id: \.key) { part in
                let desc = Theme.composition[part.key] ?? ("未归类", Color.gray)
                let percent = ratio(part.tokens, report.used)
                VStack(spacing: 5) {
                    PairLine(desc.0, value: number(part.tokens) + "  ·  " + pct(percent, 1)).monospacedDigit()
                    GaugeBar(value: percent, tint: desc.1)
                }
            }
            Text("按可见文本估算并以最近请求校准，工具返回超过约 4,000 tokens 的有 \(report.largeTools) 条。").font(.caption).foregroundStyle(
                .secondary)
            ranks("AGENTS.md", report.agents)
            ranks("技能目录", report.skills)
        }
    }
}

private struct Requests: View {
    let report: Report
    var body: some View {
        let points = Array(report.requests.suffix(40))
        let peak = max(1, points.map(\.used).max() ?? 1)
        LazyVStack(alignment: .leading, spacing: Theme.gap) {
            Text("最近 \(points.count) 次请求 · 上下文占用").font(.headline)
            if !points.isEmpty {
                Canvas { context, size in
                    var path = Path()
                    for (i, p) in points.enumerated() {
                        let x = CGFloat(i) * (size.width - 8) / CGFloat(max(1, points.count - 1)) + 4
                        let y = size.height - 4 - CGFloat(p.used) / CGFloat(peak) * (size.height - 8)
                        if i == 0 {
                            path.move(to: CGPoint(x: x, y: y))
                        } else {
                            path.addLine(to: CGPoint(x: x, y: y))
                        }
                        if i == points.count - 1 {
                            context.fill(
                                Path(ellipseIn: CGRect(x: x - 3, y: y - 3, width: 6, height: 6)),
                                with: .color(Theme.accent))
                        }
                    }
                    context.stroke(path, with: .color(Theme.accent), lineWidth: 2)
                }.frame(height: 78)
                PairLine("峰值  " + number(peak), value: "最新  " + number(report.used)).font(.caption)
            } else {
                Text("等待首个请求完成。")
            }
            HStack {
                Metric("上轮首字延迟", duration(report.ttfbMs))
                Metric("上轮耗时", duration(report.durationMs))
            }
            if !report.compactions.isEmpty {
                Divider()
                Text("压缩前 → 下次请求").font(.headline)
                ForEach(report.compactions.indices.reversed(), id: \.self) { i in
                    let c = report.compactions[i]
                    PairLine(stamp(c.at), value: number(c.before) + " → " + number(c.after))
                }
            }
            Divider()
            Text("请求明细").font(.headline)
            ForEach(report.requests.reversed(), id: \.index) { q in
                DisclosureGroup {
                    VStack(spacing: 8) {
                        HStack {
                            Metric("输入", number(q.input))
                            Metric("输出", number(q.output))
                        }
                        HStack {
                            Metric("缓存输入", number(q.cached))
                            Metric("推理", number(q.reasoning))
                        }
                        HStack {
                            Metric("占用变化", number(q.delta))
                            Metric("缓存命中率", pct(ratio(q.cached, q.input), 1))
                        }
                    }.padding(.vertical, 8)
                } label: {
                    HStack {
                        Text("#\(q.index) · 第 \(q.turn) 轮").fontWeight(.medium)
                        Text(stamp(q.at)).font(.caption).foregroundStyle(.secondary)
                        Spacer()
                        Text(number(q.used)).monospacedDigit()
                    }
                }
            }
        }
    }
}

struct Inspector: View {
    @ObservedObject var state: LensState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var refreshTurns = 0
    private var snapshot: Snapshot? { state.snapshot }

    private var sessionPicker: some View {
        HStack(spacing: 6) {
            Menu {
                Button("自动跟随最近发送") { state.action(.select(nil)) }
                Divider()
                ForEach(snapshot?.threads ?? []) { thread in
                    Button {
                        state.action(.select(thread.id))
                    } label: {
                        let title = thread.name + " · " + thread.id.suffix(6)
                        if snapshot?.selected == thread.id {
                            Label(title, systemImage: "checkmark")
                        } else {
                            Text(title)
                        }
                    }
                }
            } label: {
                Text((snapshot?.pinned == nil ? "最近发送" : "已固定") + "  ·  " + (snapshot?.title ?? "选择会话"))
                    .lineLimit(1).truncationMode(.middle)
            }.menuStyle(.borderlessButton).frame(maxWidth: .infinity, alignment: .leading)
                .help(snapshot?.title ?? "选择会话")
            IconButton(
                symbol: snapshot?.pinned == nil ? "pin" : "pin.fill",
                title: snapshot?.pinned == nil ? "固定会话" : "取消固定"
            ) {
                state.action(.select(snapshot?.pinned == nil ? snapshot?.selected : nil))
            }.disabled(snapshot?.selected == nil && snapshot?.pinned == nil)
        }
    }

    @ViewBuilder private var content: some View {
        if let error = state.error ?? snapshot?.error {
            Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.orange)
            Button("重新读取") { state.action(.refresh) }
        } else if let data = snapshot {
            if state.page == .week, let week = data.week, data.threads?.isEmpty == false {
                Week(data: data, days: week)
            } else if let report = data.report {
                if report.pending || report.partialHistory || report.incompleteUsage || report.invalid > 0 {
                    Text("日志不完整，当前仅显示可核实的记录。").font(.caption).foregroundStyle(.orange)
                }
                switch state.page {
                case .overview: Overview(report: report, quotaTimeMs: state.quotaTimeMs)
                case .context: Breakdown(report: report)
                case .requests: Requests(report: report)
                case .week: Text("尚无用量记录")
                }
            } else {
                Text(data.pinned == nil ? "暂无桌面会话，请先在 Codex 发送消息。" : "固定会话暂不可用，请取消固定或切换会话。")
            }
        } else {
            Text("正在汇总本机用量…").foregroundStyle(.secondary)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 5) {
                Image(systemName: "gauge.with.dots.needle.50percent").foregroundStyle(Theme.accent)
                Text("Context Lens").font(.headline)
                Spacer()
                if state.refresh != .idle {
                    Text(state.refresh.rawValue).font(.caption).foregroundStyle(Theme.accent).lineLimit(1)
                }
                IconButton(symbol: "arrow.clockwise", title: "立即刷新") {
                    refreshTurns += 1
                    state.action(.refresh)
                }
                .rotationEffect(.degrees(Double(refreshTurns) * 360))
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.55), value: refreshTurns)
                IconButton(symbol: "chevron.up", title: "收起面板") { state.action(.toggle) }
                IconButton(symbol: "xmark", title: "隐藏小窗，点菜单栏恢复") { state.action(.hide) }
            }
            if !state.trusted {
                HStack {
                    Text("未开启窗口跟随").font(.caption)
                    Spacer()
                    Button("打开辅助功能设置") { state.action(.access) }.controlSize(.small)
                }
            }
            sessionPicker
            Picker("查看", selection: $state.page) {
                ForEach(Page.allCases, id: \.self) { p in Text(p.rawValue).tag(p) }
            }.pickerStyle(.segmented).labelsHidden().frame(maxWidth: .infinity)
            ScrollView {
                VStack(alignment: .leading, spacing: 8) { content }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
            }.id((snapshot?.selected ?? "") + state.page.rawValue)
            Divider()
            ViewThatFits(in: .horizontal) {
                HStack {
                    readStatus
                    Spacer()
                    checkedTime
                    Spacer()
                    Text("最近请求 " + stamp(snapshot?.report?.at))
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack { readStatus; Spacer(); checkedTime }
                    Text("最近请求 " + stamp(snapshot?.report?.at))
                }
            }.font(Theme.caption).foregroundStyle(.secondary)
        }.padding(.horizontal, Theme.inset).padding(.vertical, 12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var readStatus: some View {
        HStack(spacing: 4) {
            Circle().fill(snapshot?.report?.active == true ? Color.green : Color.secondary)
                .frame(width: 6, height: 6)
            Text(snapshot?.report?.active == true ? "运行中" : "本机只读")
        }
    }

    private var checkedTime: some View {
        Text("最后检查 " + (state.lastChecked?.formatted(.dateTime.hour(.twoDigits(amPM: .omitted))
            .minute(.twoDigits).second(.twoDigits)) ?? "—"))
            .monospacedDigit().help("最近一次成功读取本地统计的时间，不会主动请求模型或额度。")
    }
}
