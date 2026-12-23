import AppKit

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
            while read -r request; do echo '{"selected":"recovered"}'; done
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
        let lens = Lens()
        defer { lens.applicationWillTerminate(Notification(name: NSApplication.willTerminateNotification)) }
        func wait(_ seconds: TimeInterval, until condition: () -> Bool) {
            let limit = Date().addingTimeInterval(seconds)
            while !condition() && Date() < limit {
                RunLoop.main.run(until: Date().addingTimeInterval(0.05))
            }
            precondition(condition())
        }
        lens.read()
        wait(4) { lens.child != nil }
        let first = lens.child!
        let sent = Date()
        lens.read()
        wait(19) { lens.state.error?.contains("超时") == true && !first.isRunning }
        precondition(Date().timeIntervalSince(sent) > 14 && lens.child == nil)
        lens.read()
        wait(4) { lens.state.snapshot?.selected == "recovered" }
        precondition(lens.state.error == nil && lens.child !== first)
        let probes = try String(contentsOfFile: override + ".probes", encoding: .utf8)
        precondition(probes == "probe\n")
        print("15 秒超时、终止、刷新重启与 Node.js 缓存通过")
    }
}
