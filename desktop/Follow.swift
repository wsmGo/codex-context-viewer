import AppKit
import ApplicationServices

// 只向已在前台的 Codex 桌面端请求窗口引用、最小化状态、位置与大小。
@MainActor final class WindowFollower {
    private var pid: pid_t?
    private var target: AXUIElement?
    private var observer: AXObserver?
    var onChange: (() -> Void)?
    private var queued = false

    var trusted: Bool { AXIsProcessTrusted() }

    func request() {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
    }

    func detach() {
        if let observer {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        }
        observer = nil
        target = nil
        pid = nil
    }

    private func changed() {
        guard !queued else { return }
        queued = true
        DispatchQueue.main.async { [weak self] in
            self?.queued = false
            self?.onChange?()
        }
    }

    private func attach(_ process: pid_t) {
        detach()
        pid = process
        let app = AXUIElementCreateApplication(process)
        target = app
        AXUIElementSetMessagingTimeout(app, 0.08)
        var source: AXObserver?
        let status = AXObserverCreate(
            process,
            { _, _, _, context in
                guard let context else { return }
                MainActor.assumeIsolated {
                    Unmanaged<WindowFollower>.fromOpaque(context).takeUnretainedValue().changed()
                }
            }, &source)
        // 有的宿主不发连续移动事件，因此仍定期重新取一次窗口几何信息。
        guard status == .success, let source else {
            NSLog("Context Lens: 窗口通知不可用，使用定时位置更新。")
            return
        }
        observer = source
        let events = [
            kAXFocusedWindowChangedNotification, kAXMainWindowChangedNotification,
            kAXWindowMovedNotification, kAXWindowResizedNotification,
            kAXWindowMiniaturizedNotification, kAXWindowDeminiaturizedNotification,
            kAXUIElementDestroyedNotification,
        ]
        for event in events {
            let result = AXObserverAddNotification(
                source, app, event as CFString, Unmanaged.passUnretained(self).toOpaque())
            if result != .success { NSLog("Context Lens: %@ 通知不可用，使用定时更新。", event) }
        }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(source), .commonModes)
    }

    private func get(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
        return value
    }

    func frame(of app: NSRunningApplication) -> CGRect? {
        guard app.bundleIdentifier == "com.openai.codex", !app.isHidden, app.isActive, trusted,
            let primary = NSScreen.screens.first
        else {
            detach()
            return nil
        }
        if pid != app.processIdentifier { attach(app.processIdentifier) }
        guard let target,
            let ref = get(target, kAXFocusedWindowAttribute) ?? get(target, kAXMainWindowAttribute),
            CFGetTypeID(ref) == AXUIElementGetTypeID()
        else { return nil }
        let window = ref as! AXUIElement
        AXUIElementSetMessagingTimeout(window, 0.08)
        guard (get(window, kAXMinimizedAttribute) as? Bool) != true,
            let p = get(window, kAXPositionAttribute), let s = get(window, kAXSizeAttribute),
            CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID()
        else { return nil }
        var point = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetValue(p as! AXValue, .cgPoint, &point),
            AXValueGetValue(s as! AXValue, .cgSize, &size)
        else { return nil }
        return Placement.fromAX(CGRect(origin: point, size: size), primaryTop: primary.frame.maxY)
    }
}
