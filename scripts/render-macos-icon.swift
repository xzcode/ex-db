import AppKit
import Foundation
import CoreServices

func fail(_ message: String) -> Never {
    fputs(message + "\n", stderr)
    exit(1)
}

let arguments = CommandLine.arguments
guard arguments.count == 4 else { exit(2) }
let appURL = URL(fileURLWithPath: arguments[1], isDirectory: true)
    .standardizedFileURL.resolvingSymlinksInPath()
guard appURL.pathExtension == "app",
      FileManager.default.fileExists(atPath: appURL.path),
      let bundle = Bundle(url: appURL),
      let bundleID = bundle.bundleIdentifier,
      bundle.executableURL != nil else {
    fail("Expected a complete application bundle at \(appURL.path)")
}

// Register this particular signed bundle in Launch Services before asking
// AppKit for its icon. Never resolve the relative build path as a file type.
let status = LSRegisterURL(appURL as CFURL, true)
guard status == noErr else {
    fail("Launch Services registration failed: \(status) for \(bundleID)")
}
print("Resolving installed application icon: \(appURL.path) (\(bundleID))")

let icon = NSWorkspace.shared.icon(forFile: appURL.path)
icon.size = NSSize(width: 512, height: 512)
guard let tiff = icon.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:]) else {
    fail("Cannot export resolved application icon")
}
try png.write(to: URL(fileURLWithPath: arguments[2]))

// A successful PNG export does not mean the app icon was found. A generic
// white document icon is also a valid NSImage. Require meaningful chromatic
// content, since the locked EX DB artwork is colored, not grayscale.
let strideX = max(1, bitmap.pixelsWide / 64)
let strideY = max(1, bitmap.pixelsHigh / 64)
var visible = 0
var chromatic = 0
for y in stride(from: 0, to: bitmap.pixelsHigh, by: strideY) {
    for x in stride(from: 0, to: bitmap.pixelsWide, by: strideX) {
        guard let color = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB),
              color.alphaComponent >= 0.75 else { continue }
        visible += 1
        let hi = max(color.redComponent, max(color.greenComponent, color.blueComponent))
        let lo = min(color.redComponent, min(color.greenComponent, color.blueComponent))
        if hi - lo >= 0.10 { chromatic += 1 }
    }
}
guard visible > 0, Double(chromatic) / Double(visible) >= 0.05 else {
    fail("System-resolved icon is unexpectedly monochrome (possible generic fallback): \(chromatic)/\(visible) chromatic samples. Inspect the exported PNG.")
}
print("Exported system-resolved application icon: \(bitmap.pixelsWide)x\(bitmap.pixelsHigh); \(chromatic)/\(visible) chromatic samples")

// A full-color icon can still be wrongly inset on a second rounded tile.
// EX DB's pale database disk is a stable visual landmark. Compare its width
// to the visible tile, using the generated unmasked layer as the reference.
// On v1.2.5 native evidence the ratio was about 0.83, despite a valid PNG.
func diskWidthFraction(_ image: NSBitmapImageRep) -> Double {
    let w = image.pixelsWide, h = image.pixelsHigh
    func color(_ x: Int, _ y: Int) -> NSColor? {
        image.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB)
    }
    let xs = (0..<w).filter { (color($0, h / 2)?.alphaComponent ?? 0) >= 0.75 }
    let ys = (0..<h).filter { (color(w / 2, $0)?.alphaComponent ?? 0) >= 0.75 }
    guard let left = xs.first, let right = xs.last,
          let top = ys.first, let bottom = ys.last else { return 0 }
    let tileW = right - left + 1, tileH = bottom - top + 1
    guard tileW >= 64, tileH >= 64 else { return 0 }
    let x0 = left + Int(Double(tileW) * 0.15)
    let x1 = left + Int(Double(tileW) * 0.85)
    let y0 = top + Int(Double(tileH) * 0.15)
    let y1 = top + Int(Double(tileH) * 0.43)
    var best = 0
    for y in stride(from: y0, to: y1, by: 2) {
        var run = 0
        for x in x0..<x1 {
            if let c = color(x, y),
               c.alphaComponent >= 0.75,
               c.redComponent >= 150.0 / 255.0,
               c.greenComponent >= 184.0 / 255.0,
               c.blueComponent >= 204.0 / 255.0 {
                run += 1
                best = max(best, run)
            } else {
                run = 0
            }
        }
    }
    return Double(best) / Double(tileW)
}
guard let referenceData = try? Data(contentsOf: URL(fileURLWithPath: arguments[3])),
      let reference = NSBitmapImageRep(data: referenceData) else {
    fail("Cannot read the generated full-bleed icon reference")
}
let referenceWidth = diskWidthFraction(reference)
let actualWidth = diskWidthFraction(bitmap)
guard referenceWidth > 0.40 else { fail("Unexpected EX DB reference geometry") }
let scale = actualWidth / referenceWidth
print("Native icon artwork scale: \(scale) (disk \(actualWidth), reference \(referenceWidth))")
guard scale >= 0.93, scale <= 1.13 else {
    fail("EX DB artwork does not fill the native tile; possible duplicate enclosure")
}
