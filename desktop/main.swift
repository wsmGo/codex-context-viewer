import AppKit
import ServiceManagement
import SwiftUI

// Finder 不加载终端的启动配置。版本管理器的 shim 和 worker 使用同一环境。
enum NodeRuntime {
    static let environment = ProcessInfo.processInfo.environment.filter {
        ["HOME", "CODEX_HOME", "LANG", "TZ", "LENS_ANCHOR_THREAD"].contains($0.key)
    }

    static func candidates(home: URL, override: String?) -> [String] {
        var paths: [String] = []
        if let override, override.hasPrefix("/") { paths.append(override) }
        for name in [".volta/bin/node", ".local/share/mise/shims/node", ".asdf/shims/node", ".fnm/current/bin/node"] {
            paths.append(home.appendingPathComponent(name).path)
        }
        let fm = FileManager.default
        let base = home.appendingPathComponent(".nvm/versions/node")
        if fm.fileExists(atPath: base.path) {
            do {
                let names = try fm.contentsOfDirectory(atPath: base.path)
                paths += names.filter { $0.hasPrefix("v") }
                    .sorted { $0.compare($1, options: .numeric) == .orderedDescending }
                    .map { base.appendingPathComponent($0 + "/bin/node").path }
            } catch { NSLog("Context Lens: 无法列出本机 Node.js 版本。") }
        }
        return paths + ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
    }

    static func find(in paths: [String]) -> URL? {
        for path in paths where FileManager.default.isExecutableFile(atPath: path) {
            let task = Process()
            let output = Pipe()
            let done = DispatchSemaphore(value: 0)
            task.executableURL = URL(fileURLWithPath: path)
            task.arguments = ["-v"]
            task.environment = environment
            task.standardInput = FileHandle.nullDevice
            task.standardError = FileHandle.nullDevice
            task.standardOutput = output
            task.terminationHandler = { _ in done.signal() }
            do { try task.run() } catch { continue }
            // 某个 shim 无响应时，继续尝试其余安装位置。
            guard done.wait(timeout: .now() + 2) == .success else {
                if task.isRunning { task.terminate() }
                continue
            }
            guard task.terminationStatus == 0,
                let raw = String(data: output.fileHandleForReading.availableData, encoding: .utf8)
            else { continue }
            let version = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if version.range(of: #"^v[0-9]+\.[0-9]+\.[0-9]+$"#, options: .regularExpression) != nil,
                version.compare("v22.18.0", options: .numeric) != .orderedAscending
            { return task.executableURL }
        }
        return nil
    }
}

protocol LoginService {
    var status: SMAppService.Status { get }
    func register() throws
    func unregister() throws
}
extension SMAppService: LoginService {}

@MainActor final class Lens: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let state = LensState()
    private let follower = WindowFollower()
    private lazy var capsule = LensPanel(
        view: LensCapsule(state: state), size: CGSize(width: 220, height: 30), radius: 15)
    private lazy var inspector = LensPanel(
        view: Inspector(state: state), size: CGSize(width: 364, height: 570), radius: 20)
    private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private let menu = NSMenu()
    private let show = NSMenuItem(title: "显示小窗", action: #selector(toggle), keyEquivalent: "")
    private let size = NSMenuItem(title: "展开面板", action: #selector(fold), keyEquivalent: "")
    private let stick = NSMenuItem(title: "切换应用时仍显示", action: #selector(alwaysVisible), keyEquivalent: "")
    let login = NSMenuItem(title: "登录时启动", action: #selector(toggleLogin), keyEquivalent: "")
    let loginFailure = NSMenuItem(title: "", action: nil, keyEquivalent: "")
    private let service: LoginService
    private let defaults: UserDefaults
    private let access = NSMenuItem(title: "开启窗口跟随…", action: #selector(settings), keyEquivalent: "")
    private var hidden = false
    private var keepVisible = false
    private var manual = false
    private(set) var left: Bool
    private(set) var offset: CGFloat
    private var bounds: CGRect?
    private var lastPlacement: Placement?
    private var transition = 0
    private var timer: Timer?
    private var tracking: Timer?
    private var binary: URL?
    private var locating = false
    private(set) var child: Process?
    private var input: FileHandle?
    private var awaiting = false
    private var responseTimeout: Timer?
    private var queuedRefresh = false
    private var feedbackTimer: Timer?
    private var pinned: String?
    private var requestPin: String?
    private let resources = Bundle.main.resourceURL!
    private let diagnosticsUntil = Date().addingTimeInterval(
        CommandLine.arguments.contains("--diagnostics") ? 120 : 0)
    private var lastStatus = ""

    init(defaults: UserDefaults = .standard, service: LoginService = SMAppService.mainApp) {
        self.defaults = defaults
        self.service = service
        left = defaults.bool(forKey: "dockLeft")
        let saved = defaults.double(forKey: "dockOffset")
        offset = saved.isFinite ? max(0, saved) : 0
        super.init()
        state.expanded = defaults.bool(forKey: "panelExpanded")
        size.title = state.expanded ? "收起为胶囊" : "展开面板"
    }

    // 菜单每次打开都读取系统状态，以反映用户在系统设置中的变更。
    func menuNeedsUpdate(_ menu: NSMenu) {
        let status = service.status
        login.state = status == .enabled ? .on : .off
        login.title = status == .requiresApproval ? "登录时启动（需系统允许）…" : "登录时启动"
    }

    @objc private func toggleLogin() {
        changeLogin(enabled: login.state != .on)
    }

    func changeLogin(enabled: Bool) {
        loginFailure.isHidden = true
        defer { menuNeedsUpdate(menu) }
        do {
            switch service.status {
            case .enabled:
                if !enabled { try service.unregister() }
            // 首次注册时，系统可能还没有当前应用的登录项记录。
            case .notRegistered, .notFound:
                if enabled { try service.register() }
            case .requiresApproval:
                break
            @unknown default:
                throw CocoaError(.featureUnsupported)
            }
            if service.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
        } catch {
            // 登录项失败不阻塞小窗和统计进程的启动。
            let failure = error as NSError
            loginFailure.title = "登录项设置失败（\(failure.code)），请重试"
            loginFailure.toolTip = failure.localizedDescription
            loginFailure.isHidden = false
            NSLog("Context Lens: 登录项设置失败 %@ %ld", failure.domain, failure.code)
        }
    }

    func dock(left: Bool, offset: CGFloat) {
        self.left = left
        self.offset = max(0, offset)
        defaults.set(left, forKey: "dockLeft")
        defaults.set(Double(self.offset), forKey: "dockOffset")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        item.button?.image = NSImage(
            systemSymbolName: "gauge.with.dots.needle.50percent", accessibilityDescription: "Context Lens")
        item.button?.title = " —"
        item.button?.toolTip = "Context Lens · 上下文占用"
        menu.addItem(withTitle: "Context Lens", action: nil, keyEquivalent: "")
        menu.delegate = self
        loginFailure.isEnabled = false
        loginFailure.isHidden = true
        for entry in [show, size, stick, login, loginFailure, access] {
            entry.target = self
            menu.addItem(entry)
        }
        menu.addItem(withTitle: "移回窗口右上角", action: #selector(reset), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(
            withTitle: "退出 Context Lens", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.autoenablesItems = false
        menu.items.first?.isEnabled = false
        item.menu = menu
        if CommandLine.arguments.contains("--enable-login-item") { changeLogin(enabled: true) }
        if CommandLine.arguments.contains("--diagnostics") {
            NSLog("Context Lens: 登录项状态 %ld", service.status.rawValue)
        }
        state.action = { [weak self] action in self?.act(action) }
        capsule.clicked = { [weak self] in self?.fold() }
        capsule.dropped = { [weak self] point in
            guard let self, let bounds = self.bounds else { return }
            self.dock(left: point.x < bounds.midX, offset: bounds.maxY - point.y - 63)
            self.sync()
        }
        inspector.escape = { [weak self] in self?.fold() }
        follower.onChange = { [weak self] in self?.sync() }
        let center = NSWorkspace.shared.notificationCenter
        for event in [
            NSWorkspace.didActivateApplicationNotification, NSWorkspace.didHideApplicationNotification,
            NSWorkspace.activeSpaceDidChangeNotification, NSWorkspace.didWakeNotification,
        ] {
            center.addObserver(self, selector: #selector(changed), name: event, object: nil)
        }
        NotificationCenter.default.addObserver(
            self, selector: #selector(changed),
            name: NSApplication.didChangeScreenParametersNotification, object: nil)
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.read() }
        }
        tracking = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.sync() }
        }
        tracking?.tolerance = 0.06
        tracking?.fireDate = Date.now.addingTimeInterval(0.35)
        sync()
        read()
        // 仅首次启动提示。用户拒绝后保留菜单栏和独立模式，允许稍后手动开启。
        if !state.trusted && !UserDefaults.standard.bool(forKey: "askedForWindowFollow") {
            UserDefaults.standard.set(true, forKey: "askedForWindowFollow")
            follower.request()
        }
    }

    @objc private func settings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"),
            !NSWorkspace.shared.open(url)
        {
            showError("请在系统设置的隐私与安全性中打开辅助功能。")
        }
    }

    @objc func changed(_ notification: Notification) {
        if notification.name == NSWorkspace.didWakeNotification { read() }
        manual = false
        sync()
    }

    private func sync() {
        guard !capsule.dragging else { return }
        let trusted = follower.trusted
        if state.trusted != trusted { state.trusted = trusted }
        let front = NSWorkspace.shared.frontmostApplication
        let inChat = front?.bundleIdentifier == "com.openai.codex" && front?.isHidden == false
        let following = trusted && inChat && !hidden
        if !following { follower.detach() }
        let screens = NSScreen.screens.map(\.visibleFrame)
        if following, let front {
            bounds = follower.frame(of: front)
        } else if inChat || keepVisible || manual {
            bounds = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame
        } else {
            bounds = nil
        }
        access.title = !trusted ? "开启窗口跟随…" : following && bounds == nil ? "等待可用的 Codex 桌面端窗口" : "窗口跟随已开启"
        access.isEnabled = !trusted
        let placement = bounds.flatMap { Placement.fit(window: $0, screens: screens, left: left, offset: offset) }
        if Date.now < diagnosticsUntil {
            let status =
                "trusted=\(trusted) front=\(inChat) attached=\(following && placement != nil && !hidden) ready=\(state.snapshot?.report != nil)"
            if status != lastStatus {
                NSLog("Context Lens: %@", status)
                lastStatus = status
            }
        }
        guard !hidden, let placement else {
            if capsule.isVisible || inspector.isVisible {
                transition += 1
                capsule.orderOut(nil)
                inspector.orderOut(nil)
            }
            show.title = "显示小窗"
            lastPlacement = nil
            return
        }
        show.title = "隐藏小窗"
        if capsule.frame != placement.capsule { capsule.setFrame(placement.capsule, display: true) }
        if !capsule.isVisible { capsule.orderFrontRegardless() }
        if state.expanded {
            if !inspector.isVisible {
                reveal(placement.inspector)
            } else if lastPlacement?.inspector != placement.inspector {
                inspector.setFrame(placement.inspector, display: true)
            }
        }
        lastPlacement = placement
    }

    private func reveal(_ frame: CGRect) {
        transition += 1
        let animate = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        inspector.setFrame(animate ? frame.offsetBy(dx: left ? -6 : 6, dy: 6) : frame, display: true)
        inspector.alphaValue = animate ? 0 : 1
        inspector.orderFrontRegardless()
        if animate {
            NSAnimationContext.runAnimationGroup { context in
                context.duration = 0.18
                context.timingFunction = CAMediaTimingFunction(name: .easeOut)
                inspector.animator().alphaValue = 1
                inspector.animator().setFrame(frame, display: true)
            }
        }
    }

    @objc private func fold() {
        if hidden || !capsule.isVisible {
            hidden = false
            manual = true
        }
        state.expanded.toggle()
        defaults.set(state.expanded, forKey: "panelExpanded")
        size.title = state.expanded ? "收起为胶囊" : "展开面板"
        if state.expanded, inspector.isVisible { inspector.orderOut(nil) }
        if !state.expanded {
            transition += 1
            let id = transition
            NSAnimationContext.runAnimationGroup { context in
                context.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.12
                inspector.animator().alphaValue = 0
            } completionHandler: { [weak self] in
                MainActor.assumeIsolated {
                    if self?.transition == id { self?.inspector.orderOut(nil) }
                }
            }
        }
        sync()
    }
    @objc private func toggle() {
        hidden = capsule.isVisible
        manual = !hidden
        sync()
    }
    @objc private func reset() {
        dock(left: false, offset: 0)
        hidden = false
        manual = true
        sync()
    }
    @objc private func alwaysVisible() {
        keepVisible.toggle()
        stick.state = keepVisible ? .on : .off
        manual = false
        if keepVisible { hidden = false }
        sync()
    }

    func act(_ action: LensAction) {
        switch action {
        case .toggle: fold()
        case .hide:
            hidden = true
            sync()
        case .refresh:
            feedbackTimer?.invalidate()
            state.refresh = .reading
            // 自动读取已经发出时，合并连点，在返回后立即补读最新日志。
            if awaiting { queuedRefresh = true } else { read() }
        case .access: settings()
        case .select(let id):
            if state.refresh != .reading { state.refresh = .idle }
            pinned = id
            read()
        case .dock(let side):
            dock(left: side, offset: 0)
            sync()
        case .reset: reset()
        }
    }

    private func locateNode() {
        locating = true
        DispatchQueue.global(qos: .utility).async {
            let paths = NodeRuntime.candidates(
                home: FileManager.default.homeDirectoryForCurrentUser,
                override: ProcessInfo.processInfo.environment["NODE_BIN"])
            let found = NodeRuntime.find(in: paths)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                self.locating = false
                guard let found else {
                    self.showError("未找到 Node.js 22.18.0 或更高版本。请检查 NODE_BIN 或安装路径。")
                    return
                }
                self.binary = found
                self.read()
            }
        }
    }

    private func start(_ binary: URL) throws {
        let task = Process()
        let stdin = Pipe()
        let stdout = Pipe()
        task.executableURL = binary
        task.arguments = [resources.appendingPathComponent("desktop/worker.ts").path]
        task.environment = NodeRuntime.environment
        task.standardInput = stdin
        task.standardOutput = stdout
        try task.run()
        input = stdin.fileHandleForWriting
        child = task
        // 同时最多有一份请求在途。管道可能分多次送达长会话统计。
        let stream = stdout.fileHandleForReading
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var buffer = Data()
            while true {
                let chunk = stream.availableData
                if chunk.isEmpty { break }
                buffer.append(chunk)
                while let end = buffer.firstIndex(of: 10) {
                    let line = Data(buffer[..<end])
                    buffer.removeSubrange(...end)
                    DispatchQueue.main.async {
                        guard let owner = self, owner.child === task, owner.awaiting else { return }
                        owner.receive(line)
                    }
                }
            }
            DispatchQueue.main.async {
                guard let owner = self, owner.child === task else { return }
                owner.workerFailed("统计服务未运行。请检查 Node.js 版本（需 22.18+），再点击刷新。")
            }
        }
    }

    private func finishRequest() {
        responseTimeout?.invalidate()
        responseTimeout = nil
        awaiting = false
    }

    private func stopWorker() {
        finishRequest()
        let task = child
        child = nil
        input?.closeFile()
        input = nil
        if let task, task.isRunning { task.terminate() }
    }

    private func workerFailed(_ message: String) {
        stopWorker()
        let retry = queuedRefresh
        queuedRefresh = false
        showError(message)
        if retry { act(.refresh) }
    }

    func read() {
        // 额度倒计时独立于日志变化和读取结果，唤醒时也要立即隐藏过期值。
        state.quotaTimeMs = Date.now.timeIntervalSince1970 * 1000
        guard !awaiting, !locating else { return }
        guard let binary else { return locateNode() }
        do {
            if child == nil { try start(binary) }
            guard let input else { throw CocoaError(.fileWriteUnknown) }
            requestPin = pinned
            var bytes = try JSONSerialization.data(withJSONObject: ["pinned": pinned as Any])
            bytes.append(10)
            try input.write(contentsOf: bytes)
            awaiting = true
            responseTimeout = Timer.scheduledTimer(withTimeInterval: 15, repeats: false) { [weak self] timer in
                MainActor.assumeIsolated {
                    guard let self, self.awaiting, self.responseTimeout === timer else { return }
                    self.workerFailed("统计服务响应超时，下一次刷新将自动重启。")
                }
            }
        } catch {
            stopWorker()
            self.binary = nil
            showError("本地统计服务启动失败。请检查 Node.js 与应用文件。")
        }
    }

    private func receive(_ line: Data) {
        finishRequest()
        guard requestPin == pinned && !queuedRefresh else {
            queuedRefresh = false
            read()
            return
        }
        do {
            let data = try JSONDecoder().decode(Snapshot.self, from: line)
            if let error = data.error {
                showError(error)
                return
            }
            state.lastChecked = Date()
            if state.refresh == .reading {
                state.refresh = data == state.snapshot ? .unchanged : .updated
                feedbackTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: false) { [weak self] _ in
                    MainActor.assumeIsolated { self?.state.refresh = .idle }
                }
            }
            state.error = nil
            state.snapshot = data
            if let percent = data.report?.percent {
                item.button?.title = String(format: " %.0f%%", percent)
            } else {
                item.button?.title = " —"
            }
            sync()
        } catch { showError("统计响应格式异常，请刷新。") }
    }
    private func showError(_ message: String) {
        feedbackTimer?.invalidate()
        state.refresh = .idle
        item.button?.title = " !"
        state.snapshot = nil
        state.error = message
    }

    func applicationWillTerminate(_ notification: Notification) {
        timer?.invalidate()
        tracking?.invalidate()
        feedbackTimer?.invalidate()
        follower.detach()
        stopWorker()
    }
}
#if LENS_TESTS
try MainActor.assumeIsolated { try DesktopTests.run() }
#else
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let lens = Lens()
    app.setActivationPolicy(.accessory)
    app.delegate = lens
    withExtendedLifetime(lens) { app.run() }
}
#endif
