import AppKit
// 使用插件的原始矢量标识生成 macOS 所需的各级图标。
let directory = URL(fileURLWithPath: CommandLine.arguments[1])
let image = NSImage(contentsOfFile: "plugins/context-viewer/icon.svg")!
for size in [16, 32, 128, 256, 512] {
    for scale in 1...2 {
        let n = size * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: n, pixelsHigh: n,
          bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        let pad = CGFloat(n) * 0.09
        image.draw(in: CGRect(x: 0,y: 0,width: n,height: n).insetBy(dx: pad,dy: pad))
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(size)x\(size)" + (scale == 2 ? "@2x" : "") + ".png"
        try bitmap.representation(using: .png,properties: [:])!.write(to:directory.appendingPathComponent(name))
    }
}
