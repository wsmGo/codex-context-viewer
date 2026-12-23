import AppKit
import SwiftUI

@MainActor final class LensPanel: NSPanel {
    private var down: CGPoint?
    private var origin = CGPoint.zero
    private(set) var dragging = false
    var dropped: ((CGPoint) -> Void)?
    var clicked: (() -> Void)?
    var escape: (() -> Void)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    init<Content: View>(view: Content, size: CGSize, radius: CGFloat) {
        super.init(
            contentRect: CGRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered, defer: false)
        title = "Context Lens"
        level = .floating
        isFloatingPanel = true
        becomesKeyOnlyIfNeeded = true
        hidesOnDeactivate = false
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        isReleasedWhenClosed = false
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        animationBehavior = .none
        let host = NSHostingView(rootView: view)
        host.sizingOptions = []
        host.frame = CGRect(origin: .zero, size: size)
        host.autoresizingMask = [.width, .height]
        #if MACOS_26_SDK
        if #available(macOS 26, *) {
            let glass = NSGlassEffectView(frame: host.frame)
            glass.cornerRadius = radius
            glass.contentView = host
            contentView = glass
            return
        }
        #endif
        let material = NSVisualEffectView(frame: host.frame)
        material.blendingMode = .behindWindow
        material.material = .popover
        material.state = .active
        material.wantsLayer = true
        material.layer?.cornerRadius = radius
        material.layer?.masksToBounds = true
        material.addSubview(host)
        contentView = material
    }

    // 只处理胶囊自己收到的鼠标事件。小幅抖动按单击处理，不装全局事件监听器。
    override func sendEvent(_ event: NSEvent) {
        if event.type == .keyDown && event.keyCode == 53 {
            escape?()
            return
        }
        if let dropped {
            switch event.type {
            case .leftMouseDown where !event.modifierFlags.contains(.control):
                down = NSEvent.mouseLocation
                origin = frame.origin
                return
            case .leftMouseDragged:
                if let down {
                    let p = NSEvent.mouseLocation
                    if hypot(p.x - down.x, p.y - down.y) > 4 { dragging = true }
                    if dragging { setFrameOrigin(CGPoint(x: origin.x + p.x - down.x, y: origin.y + p.y - down.y)) }
                    return
                }
            case .leftMouseUp:
                if down != nil {
                    down = nil
                    if dragging {
                        dragging = false
                        dropped(NSEvent.mouseLocation)
                    } else {
                        clicked?()
                    }
                    return
                }
            default: break
            }
        }
        super.sendEvent(event)
    }
}
