// Asks macOS for the Finder thumbnail of each file named, the way Finder does
// (`QLThumbnailGenerator`, asking for a thumbnail and never an icon), and says which extension the
// system's thumbnail agent launched for it, from the log (#1560): macOS's own text thumbnailer
// (`com.apple.quicklook.thumbnail.TextExtension`) lists every type that conforms to plain text, and an
// extension that lists a file's type is asked too: on the Mac measured in #1737 an app's extension was
// launched for Markdown and `.qmd`, not Apple's. docs/releasing.md ("Finder thumbnails") says what it
// found, and how to read this. It registers nothing and changes no file: each file is
// copied to a folder of its own in the temporary items first, and the copy is removed, since the
// system keeps the thumbnails it has made and launches no extension for a file it has one of.
//
//   swift apps/desktop/scripts/thumbnail-probe.swift <file> [<file> ...]
//
// Prints one line a file: the file's name, what macOS gave back ("a thumbnail 512x512" or the error),
// and the bundle identifiers of the extensions that were launched meanwhile. The log is read a few
// seconds after each request, since the agent writes it a moment late. With PROBE_PICTURES set to a
// folder it also writes each thumbnail it gets there, as `<file name>.png`. With PROBE_EXPECT set to a
// bundle identifier (`md.redlines.editor.thumbnail`) it exits 1 when that extension was not launched
// for a file, or was launched and no thumbnail came back, so that a release build's Test Drive can fail on a Markdown thumbnail that is Apple's.

import Foundation
import ImageIO
import QuickLookThumbnailing
import UniformTypeIdentifiers

/// The thumbnail, or why there is none, of the file at `url`.
func thumbnail(of url: URL) -> (said: String, got: Bool) {
    let request = QLThumbnailGenerator.Request(
        fileAt: url, size: CGSize(width: 256, height: 256), scale: 2, representationTypes: .thumbnail)
    let done = DispatchSemaphore(value: 0)
    var said = "no answer in 30 seconds"
    var got = false
    QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { representation, error in
        if let representation {
            got = true
            said = "a thumbnail \(representation.cgImage.width)x\(representation.cgImage.height)"
            if let folder = ProcessInfo.processInfo.environment["PROBE_PICTURES"],
               let out = CGImageDestinationCreateWithURL(
                   URL(fileURLWithPath: folder).appendingPathComponent(url.lastPathComponent + ".png") as CFURL,
                   UTType.png.identifier as CFString, 1, nil) {
                CGImageDestinationAddImage(out, representation.cgImage, nil)
                CGImageDestinationFinalize(out)
            }
        } else {
            said = "no thumbnail (\((error as NSError?)?.localizedDescription ?? "no reason given"))"
        }
        done.signal()
    }
    _ = done.wait(timeout: .now() + 30)
    return (said, got)
}

/// The extensions that the thumbnail agent launched since `start`, by bundle identifier.
func launched(since start: Date) -> [String] {
    let format = DateFormatter()
    format.dateFormat = "yyyy-MM-dd HH:mm:ss"
    let log = Process()
    log.executableURL = URL(fileURLWithPath: "/usr/bin/log")
    log.arguments = [
        "show", "--style", "compact", "--start", format.string(from: start),
        "--predicate", "process CONTAINS \"ThumbnailsAgent\" AND eventMessage CONTAINS \"Launching process with config\"",
    ]
    let pipe = Pipe()
    log.standardOutput = pipe
    log.standardError = FileHandle.nullDevice
    guard (try? log.run()) != nil else { return [] }
    let text = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
    log.waitUntilExit()
    let found = try? NSRegularExpression(pattern: "bundleID: ([A-Za-z0-9._-]+)")
    var names: [String] = []
    for match in found?.matches(in: text, range: NSRange(text.startIndex..., in: text)) ?? [] {
        if let range = Range(match.range(at: 1), in: text), !names.contains(String(text[range])) {
            names.append(String(text[range]))
        }
    }
    return names
}

let paths = Array(CommandLine.arguments.dropFirst())
if paths.isEmpty {
    FileHandle.standardError.write(Data("usage: swift thumbnail-probe.swift <file> [<file> ...]\n".utf8))
    exit(2)
}
let folder = FileManager.default.temporaryDirectory.appendingPathComponent("thumbnail-probe-\(UUID().uuidString)")
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: folder) }
let expected = ProcessInfo.processInfo.environment["PROBE_EXPECT"]
var missed = false
for path in paths {
    let original = URL(fileURLWithPath: path)
    let copy = folder.appendingPathComponent(original.lastPathComponent)
    try? FileManager.default.removeItem(at: copy)
    do { try FileManager.default.copyItem(at: original, to: copy) } catch {
        print("\(original.lastPathComponent): can't read it (\(error.localizedDescription))")
        continue
    }
    let start = Date().addingTimeInterval(-1)
    let (said, got) = thumbnail(of: copy)
    Thread.sleep(forTimeInterval: 3)
    let who = launched(since: start)
    print("\(original.lastPathComponent): \(said); launched \(who.isEmpty ? "nothing" : who.joined(separator: ", "))")
    // The extension launched but gave nothing back (it crashed, or timed out) is as much a miss.
    if let expected, !who.contains(expected) || !got { missed = true }
}
if missed {
    try? FileManager.default.removeItem(at: folder)
    FileHandle.standardError.write(Data("the extension \(expected ?? "") was not launched, or gave no thumbnail, for every file\n".utf8))
    exit(1)
}
