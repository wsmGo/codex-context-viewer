import CoreGraphics
import Foundation

// AX 的原点在主屏左上，AppKit 在主屏左下。副屏可以位于主屏任意一侧。
struct Placement: Equatable {
    let capsule: CGRect
    let inspector: CGRect

    static func fromAX(_ rect: CGRect, primaryTop: CGFloat) -> CGRect {
        CGRect(x: rect.minX, y: primaryTop - rect.maxY, width: rect.width, height: rect.height)
    }

    static func fit(window: CGRect, screens: [CGRect], left: Bool, offset: CGFloat = 0) -> Placement? {
        guard window.width >= 280, window.height >= 150,
            window.origin.x.isFinite, window.origin.y.isFinite,
            window.width.isFinite, window.height.isFinite
        else { return nil }
        // 跨显示器时选可见面积最大的区域，避免面板落在显示器之间。
        let candidates = screens.map { $0.intersection(window) }
            .filter { $0.width >= 244 && $0.height >= 120 }
        guard let area = candidates.max(by: { $0.width * $0.height < $1.width * $1.height }) else { return nil }
        let inTitle = area.width >= 740 && !left && offset < 12
        let width: CGFloat = 220
        let inset: CGFloat = inTitle ? 128 : 12
        let x = left ? area.minX + inset : area.maxX - inset - width
        let top = area.maxY - min(area.height - 40, inTitle ? 6 : 48 + max(0, offset))
        let capsule = CGRect(x: x.rounded(), y: (top - 30).rounded(), width: width, height: 30)
        let w = min(364, area.width - 16)
        let below = capsule.minY - area.minY - 16
        let above = area.maxY - capsule.maxY - 16
        let upwards = below < 400 && above > below
        let space = upwards ? above : below
        // 极矮的窗口中优先保证面板可操作，允许展开态覆盖胶囊。
        let h = min(570, max(space, min(350, area.height - 16)))
        let detailX = left ? area.minX + 8 : area.maxX - w - 8
        let detailY = upwards ? min(area.maxY - h - 8, capsule.maxY + 8) : max(area.minY + 8, capsule.minY - h - 8)
        return Placement(
            capsule: capsule, inspector: CGRect(x: detailX.rounded(), y: detailY.rounded(), width: w, height: h))
    }
}

struct Snapshot: Decodable, Equatable {
    struct Session: Decodable, Equatable, Identifiable { let id, name: String }
    struct Day: Decodable, Equatable {
        let date: String
        let input, output, cached: Int?
        let requests: Int
        var tokens: Int? {
            guard let input, let output else { return nil }
            return input + output
        }
    }
    let threads: [Session]?
    let selected, pinned, error: String?
    let limited: Bool?
    let skipped: Int?
    let week: [Day]?
    let report: Report?
    var title: String? { threads?.first { $0.id == selected }?.name }
}

struct Report: Decodable, Equatable {
    struct Limit: Decodable, Equatable {
        let minutes: Int
        let percent: Double
        let reset: Double?
        let at: Double
        func remaining(at time: Double = Date.now.timeIntervalSince1970 * 1000) -> Double? {
            guard (0...100).contains(percent), reset.map({ $0 > time }) ?? true else { return nil }
            return 100 - percent
        }
    }
    struct Totals: Decodable, Equatable { let input, output, cached: Int? }
    struct Part: Decodable, Equatable {
        let key: String
        let tokens: Int
    }
    struct Rank: Decodable, Equatable {
        let name: String
        let tokens: Int
    }
    struct Compact: Decodable, Equatable {
        let at: Double
        let before, after: Int?
    }
    struct Request: Decodable, Equatable {
        let index, turn, used: Int
        let at: Double
        let input, output, cached, reasoning, delta: Int?
    }
    let model: String?
    let active, pending, partialHistory, incompleteUsage: Bool
    let invalid, largeTools: Int
    let at: Double?
    let used, window, ttfbMs, durationMs: Int?
    let total: Totals
    let limits: [Limit]
    let requests: [Request]
    let parts: [Part]
    let agents, skills: [Rank]
    let compactions: [Compact]
    var percent: Double? { ratio(used, window) }
    func quota(_ minutes: Int) -> Limit? { limits.first { $0.minutes == minutes } }
}

func ratio(_ numerator: Int?, _ denominator: Int?) -> Double? {
    guard let n = numerator, let d = denominator, d > 0 else { return nil }
    return Double(n) * 100 / Double(d)
}
