import AppKit
import ServiceManagement

private final class TestLogin: LoginService {
    var status = SMAppService.Status.notRegistered
    var changes = [Bool]()
    var registrationFails = false
    func register() throws {
        if registrationFails { throw CocoaError(.fileWriteNoPermission) }
        changes.append(true)
        status = .enabled
    }
    func unregister() throws { changes.append(false); status = .notRegistered }
}

// 不写入用户实际的应用偏好或登录项。
private final class TestDefaults: UserDefaults {
    private var values = [String: Any]()
    override func bool(forKey key: String) -> Bool { values[key] as? Bool ?? false }
    override func double(forKey key: String) -> Double { values[key] as? Double ?? 0 }
    override func set(_ value: Bool, forKey key: String) { values[key] = value }
    override func set(_ value: Double, forKey key: String) { values[key] = value }
}

@MainActor enum DesktopTests {
    static func run() throws {
        let fm = FileManager.default
        let home = fm.temporaryDirectory.appendingPathComponent("lens-tests-" + UUID().uuidString)
        func script(_ name: String, _ body: String) throws -> String {
            let url = home.appendingPathComponent(name)
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try ("#!/bin/sh\n" + body + "\n").write(to: url, atomically: false, encoding: .utf8)
            try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
            return url.path
        }
        let old = try script(".nvm/versions/node/v30.0.0/bin/node", "echo v22.17.99")
        let good = try script(".nvm/versions/node/v22.18.0/bin/node", "echo v22.18.0")
        let bad = try script(".volta/bin/node", "echo v25.0.0; exit 1")
        let invalid = try script(".asdf/shims/node", "echo v24.0.0-rc.1")
        let stuck = try script(".fnm/current/bin/node", "exec /bin/sleep 60")
        let override = try script("custom node", """
            if [ "$1" = "-v" ]; then
              echo probe >> "$0.probes"
              echo v24.0.0
              exit 0
            fi
            if [ ! -f "$0.started" ]; then
              echo started > "$0.started"
              read -r first
              exec /bin/sleep 60
            fi
            i=0
            while read -r request; do
              i=$((i+1))
              echo "$i" >> "$0.reads"
              case "$i" in
                1|2) echo '{"selected":"recovered"}' ;;
                3|8) sleep 0.2; echo '{"selected":"stale"}' ;;
                4|6) echo '{"selected":"latest"}' ;;
                5) echo '{"error":"模拟读取失败"}' ;;
                7) echo 'invalid' ;;
                9) echo "$request" ;;
                *) echo '{"error":"出现额外读取"}' ;;
              esac
            done
            """)
        let paths = NodeRuntime.candidates(home: home, override: override)
        precondition(paths == [
            override, bad, home.appendingPathComponent(".local/share/mise/shims/node").path,
            invalid, stuck, old, good, "/opt/homebrew/bin/node", "/usr/local/bin/node",
        ])
        precondition(NodeRuntime.find(in: [bad, invalid, old]) == nil)
        precondition(NodeRuntime.find(in: [stuck, old, good])?.path == good)
        print("Node.js 探测顺序、版本边界与无响应回退通过")

        setenv("NODE_BIN", override, 1)
        _ = NSApplication.shared
        let preferences = TestDefaults()
        let login = TestLogin()
        let lens = Lens(defaults: preferences, service: login)
        defer { lens.applicationWillTerminate(Notification(name: NSApplication.willTerminateNotification)) }
        let menu = NSMenu()
        lens.menuNeedsUpdate(menu)
        precondition(login.changes.isEmpty && lens.login.state == .off)
        lens.changeLogin(enabled: true)
        lens.changeLogin(enabled: true)
        precondition(login.changes == [true] && lens.login.state == .on)
        lens.changeLogin(enabled: false)
        precondition(login.changes == [true, false] && lens.login.state == .off)
        login.status = .requiresApproval
        lens.menuNeedsUpdate(menu)
        precondition(lens.login.state == .off && lens.login.title.contains("需系统允许"))
        login.status = .notFound
        lens.menuNeedsUpdate(menu)
        precondition(lens.login.isEnabled && lens.login.state == .off)
        login.registrationFails = true
        lens.changeLogin(enabled: true)
        precondition(!lens.loginFailure.isHidden && lens.login.state == .off && login.changes == [true, false])
        login.registrationFails = false
        lens.changeLogin(enabled: true)
        precondition(lens.loginFailure.isHidden && lens.login.state == .on && login.changes == [true, false, true])
        login.status = .notRegistered
        lens.menuNeedsUpdate(menu)
        precondition(lens.login.state == .off)
        login.status = .enabled
        lens.menuNeedsUpdate(menu)
        precondition(lens.login.state == .on && lens.login.isEnabled && login.changes == [true, false, true])
        print("登录项默认关闭、首次无记录、失败重试、重复启用、禁用、待批准与系统状态同步通过")
        precondition(!lens.left && lens.offset == 0 && !lens.state.expanded)
        lens.dock(left: true, offset: 87)
        lens.act(.toggle)
        lens.act(.hide)
        let restored = Lens(defaults: preferences, service: login)
        precondition(restored.left && restored.offset == 87 && restored.state.expanded)
        lens.act(.toggle)
        lens.act(.reset)
        lens.act(.hide)
        let reset = Lens(defaults: preferences, service: login)
        precondition(!reset.left && reset.offset == 0 && !reset.state.expanded)
        print("拖动位置和展开状态跨启动恢复、收起和位置重置通过")
        func wait(_ seconds: TimeInterval, until condition: () -> Bool) {
            let limit = Date().addingTimeInterval(seconds)
            while !condition() && Date() < limit {
                RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            }
            precondition(condition())
        }
        lens.act(.refresh)
        precondition(lens.state.refresh == .reading && lens.state.lastChecked == nil)
        wait(4) { lens.child != nil }
        let first = lens.child!
        let sent = Date()
        lens.state.quotaTimeMs = 0
        lens.read()
        precondition(lens.state.quotaTimeMs >= sent.timeIntervalSince1970 * 1000)
        wait(19) { lens.state.error?.contains("超时") == true && !first.isRunning }
        precondition(Date().timeIntervalSince(sent) > 14 && lens.child == nil)
        precondition(lens.state.refresh == .idle && lens.state.lastChecked == nil)
        lens.state.quotaTimeMs = 0
        lens.changed(Notification(name: NSWorkspace.didWakeNotification))
        precondition(lens.state.quotaTimeMs >= sent.timeIntervalSince1970 * 1000)
        wait(4) { lens.state.snapshot?.selected == "recovered" }
        precondition(lens.state.error == nil && lens.child !== first)
        precondition(lens.state.refresh == .idle)
        let firstCheck = lens.state.lastChecked!
        let beforeRefresh = lens.state.quotaTimeMs
        lens.act(.refresh)
        precondition(lens.state.refresh == .reading)
        wait(2) { lens.state.refresh == .unchanged }
        precondition(lens.state.lastChecked! > firstCheck)
        precondition(lens.state.quotaTimeMs > beforeRefresh)

        // 自动读取刚发出，连点只补一次，不能把旧响应当成刷新结果。
        lens.read()
        lens.act(.refresh)
        lens.act(.refresh)
        lens.read()
        wait(3) { lens.state.refresh == .updated }
        precondition(lens.state.snapshot?.selected == "latest")
        let reads = try String(contentsOfFile: override + ".reads", encoding: .utf8)
        precondition(reads == "1\n2\n3\n4\n")
        wait(4) { lens.state.refresh == .idle }
        let lastSuccess = lens.state.lastChecked
        lens.act(.refresh)
        wait(2) { lens.state.error == "模拟读取失败" }
        precondition(lens.state.refresh == .idle && lens.state.lastChecked == lastSuccess)
        lens.act(.refresh)
        wait(2) { lens.state.refresh == .updated }
        precondition(lens.state.error == nil)
        let recovered = lens.state.lastChecked
        lens.act(.refresh)
        wait(2) { lens.state.error?.contains("格式异常") == true }
        precondition(lens.state.refresh == .idle && lens.state.lastChecked == recovered)
        lens.act(.refresh)
        lens.act(.select("target"))
        wait(3) { lens.state.snapshot?.pinned == "target" }
        precondition(lens.state.refresh == .updated && lens.state.error == nil)
        let quota = Report.Limit(minutes: 300, percent: 18, reset: 120_000, at: 1)
        precondition(resetLabel(quota, at: 59_999).hasPrefix("2 分钟后重置"))
        precondition(resetLabel(quota, at: 60_000).hasPrefix("1 分钟后重置"))
        precondition(quota.remaining(at: 119_999) == 82 && quota.remaining(at: 120_000) == nil)
        precondition(resetLabel(quota, at: 120_000) == "等待 Codex 新请求更新额度")
        precondition(resetLabel(nil, at: 120_000) == "未记录额度")
        print("无新快照时更新时钟、唤醒重读、倒计时与过期边界通过")
        print("手动刷新、无变化、自动读取时连点、检查时间、异常恢复、切换会话及过期额度通过")
        let probes = try String(contentsOfFile: override + ".probes", encoding: .utf8)
        precondition(probes == "probe\n")
        print("15 秒超时、终止、刷新重启与 Node.js 缓存通过")
    }
}
