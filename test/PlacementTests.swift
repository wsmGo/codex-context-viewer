import CoreGraphics
import Foundation

@main struct PlacementTests {
    static func main() throws {
        let main = CGRect(x: 0, y: 0, width: 1512, height: 950)
        let left = CGRect(x: -1200, y: 100, width: 1200, height: 860)
        let screens = [main, left]
        func layout(_ f: CGRect, left: Bool = false, offset: CGFloat = 0) -> Placement {
            Placement.fit(window: f, screens: screens, left: left, offset: offset)!
        }

        let ax = CGRect(x: 150, y: 60, width: 1000, height: 720)
        let window = Placement.fromAX(ax, primaryTop: 982)
        precondition(window.minY == 202)
        let a = layout(window)
        precondition(a.capsule.maxX == window.maxX - 128 && a.capsule.maxY == window.maxY - 6)
        let moved = layout(window.offsetBy(dx: 77, dy: -48))
        precondition(moved.capsule == a.capsule.offsetBy(dx: 77, dy: -48))
        precondition(moved.inspector == a.inspector.offsetBy(dx: 77, dy: -48))
        let wide = layout(CGRect(x: 150, y: 202, width: 1230, height: 720))
        precondition(wide.inspector.maxX == a.inspector.maxX + 230)
        let narrow = CGRect(x: 120, y: 270, width: 380, height: 540)
        let b = layout(narrow)
        precondition(b.capsule.maxY <= narrow.maxY - 48)
        precondition(!b.capsule.intersects(b.inspector))
        precondition(!layout(window, offset: 3500).inspector.intersects(layout(window, offset: 3500).capsule))
        precondition(narrow.contains(b.inspector) && narrow.contains(b.capsule))
        let onLeft = layout(window, left: true)
        precondition(onLeft.capsule.minX == window.minX + 12 && onLeft.inspector.minX == window.minX + 8)
        let clamped = layout(window, offset: 3500)
        precondition(window.contains(clamped.capsule) && window.contains(clamped.inspector))
        let across = layout(CGRect(x: -950, y: 120, width: 1220, height: 810))
        precondition(left.contains(across.capsule) && left.contains(across.inspector))
        let above = Placement.fromAX(CGRect(x: -1100, y: -80, width: 990, height: 800), primaryTop: 982)
        precondition(above.maxY == 1062)
        precondition(left.contains(layout(above).capsule))
        for bad in [
            CGRect.zero, CGRect(x: 5000, y: 0, width: 800, height: 600),
            CGRect(x: 0, y: 0, width: 250, height: 500),
        ] {
            precondition(Placement.fit(window: bad, screens: screens, left: false) == nil)
        }
        precondition(ratio(0, 100) == 0 && ratio(nil, 100) == nil && ratio(1, 0) == nil)
        let q = Report.Limit(minutes: 300, percent: 35, reset: 1000, at: 500)
        precondition(q.remaining(at: 999) == 65 && q.remaining(at: 1000) == nil)
        let day = Snapshot.Day(date: "2026-01-01", input: nil, output: 23, cached: nil, requests: 1)
        precondition(day.tokens == nil)
        let error = try JSONDecoder().decode(Snapshot.self, from: Data(#"{"error":"无法读取"}"#.utf8))
        precondition(error.error == "无法读取" && error.report == nil)
        print("PASS 移动、缩放、窄窗、左右吸附、跨屏、不可见窗口、缺失用量、额度重置、错误状态")
    }
}
