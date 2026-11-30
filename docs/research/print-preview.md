# The print dialog's preview and the margins of its print info

Status: November 2026, for [#1598](https://github.com/skadauke/redlines/issues/1598). The Mac app's
File › Print showed the pages of a document in the dialog's preview with their text at the wrong place,
the margins wrong and the end of a page over the start of the next. The PDF that Export as PDF wrote of
the same document was right. This note records why, and what was run to find out. Nothing here opened
the print dialog: a WebKit view that is never shown does the printing, in a program of 60 lines.

## What differs

Both print the same page (`src/print.ts`) with WebKit's own print operation
(`printOperationWithPrintInfo:`), and the operation is given a print info:

| | File › Print | Export as PDF |
| --- | --- | --- |
| Print info | `NSPrintInfo.sharedPrintInfo`, the person's own, itself | A copy of it |
| Margins | 0 on every side: Tauri's `print` calls wry's `print_with_options(PrintOptions::default())`, whose margins are all zero, and sets them on the shared print info | 72 pt on every side (`src-tauri/src/pdf.rs`), as the page's `@page { margin: 1in }` (`src/print.css`) |

The page's margin is the page's own, in CSS. What a print info says of margins matters to WebKit in two
places, and the page's margin only in one of them.

## What WebKit does with them

Read from WebKit's `WKPrintingView.mm` and `PrintInfoMac.mm`, and run below:

- The print info's paper size less its margins is the area WebKit lays the pages out for
  (`availablePaperWidth` and `availablePaperHeight`).
- Once the web process has returned the rects of the pages, WebKit writes the page's margin (the CSS
  `@page`) into the print info; a margin that was 0 is not always replaced.
- The preview draws each page as a bitmap of its rect, a page's content without its margin, which
  AppKit places on the sheet by the print info's margins. Printing and saving draw the pages as PDF
  pages (`drawPagesToPDF`), which hold their margin themselves.

## What was run

`print.css` and 60 paragraphs in `#rl-print`, printed by a `WKWebView` that is never shown, through
the view's own print operation with the job set to save, as `pdf.rs` does, once with print info
margins of 0 and once with 72:

| Initial margins | PDF: pages, text from x to x (the page has 6 pt of body margin of its own) | The print view's margins after it has its pages | The rect of page 1 |
| --- | --- | --- | --- |
| 0 pt (Tauri's `print`) | 11, 78 to 532 pt | top 0, right 72, bottom 0, left 72 | 468 × 648 pt at (0, 0) |
| 72 pt (`pdf.rs`) | 11, 78 to 532 pt (the same pages) | 72 on every side | 468 × 648 pt at (0, 0) |

The PDF is the same either way: its pages come of the page's own margin, so it was right all along. The
print view's margins are not: with none to start with, the top and the bottom stay none, while the
pages are 648 pt high on a sheet of 792. The preview puts each bitmap on the sheet at the top margin,
which is 0, and 72 pt too high, with 144 pt of paper under it instead of 72, and the margins of the
sheet are wrong all round, as in the report.

## What the app does

`File › Print` (`print_window`, `files.rs`) runs the app's own print operation on the Mac
(`print_with_panel`, `pdf.rs`) with the print info that Export as PDF has, which `page_info` makes: a
copy of the shared print info, which stays the person's own, with the page's 72 pt on every side. A
test (`pdf.rs`) holds the margins and that the shared print info is left as it was. The dialog edits
that copy, so once its print has run the printer, the paper, its orientation and its scale go back to
the shared print info (`keep_choices`, a second test), never the margins: the next print and the PDF
export start from what was chosen, as they did when Tauri's print edited the shared one itself. And
`src/print-setup.node.test.ts` holds that both operations are made from it and that CSS and Rust agree
on the inch. Windows and Linux keep Tauri's `print`.

## To run it again

`printcheck.swift`, in a folder of its own with `page.html` (the page's CSS and `<div id="rl-print">`
with the text), then `swiftc -O printcheck.swift -o printcheck`, `./printcheck pdf page.html 0 a.pdf`
and `./printcheck rects page.html 0`, again with 72. `pdftotext -bbox-layout a.pdf` gives the text's
places.

```swift
import AppKit
import WebKit

// printcheck pdf <page.html> <margin> <out.pdf>   prints the page to a PDF
// printcheck rects <page.html> <margin>           asks the print view for its pages, as the preview does
final class Runner: NSObject, WKNavigationDelegate {
    let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 700), configuration: WKWebViewConfiguration())
    let window = NSWindow(contentRect: NSRect(x: -5000, y: -5000, width: 900, height: 700), styleMask: [.titled], backing: .buffered, defer: false)
    let mode: String, margin: Double, out: URL?

    init(mode: String, html: URL, margin: Double, out: URL?) {
        self.mode = mode; self.margin = margin; self.out = out
        super.init()
        window.contentView = webView
        webView.navigationDelegate = self
        webView.loadFileURL(html, allowingReadAccessTo: html.deletingLastPathComponent())
    }

    func say(_ text: String) { FileHandle.standardError.write((text + "\n").data(using: .utf8)!) }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        info.topMargin = margin; info.bottomMargin = margin; info.leftMargin = margin; info.rightMargin = margin
        info.isVerticallyCentered = false
        if let out { info.jobDisposition = .save; info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = out }
        let operation = webView.printOperation(with: info)
        operation.showsPrintPanel = false
        operation.showsProgressPanel = false
        if mode == "pdf" {
            operation.runModal(for: window, delegate: self, didRun: #selector(didRun(_:success:contextInfo:)), contextInfo: nil)
            return
        }
        NSPrintOperation.current = operation
        let view = operation.view!
        var range = NSRange(location: 0, length: 0)
        _ = view.knowsPageRange(&range)
        // The rects come from the web process: run the loop until they are there.
        for _ in 0..<60 where range.length > 100_000 {
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
            _ = view.knowsPageRange(&range)
        }
        let after = operation.printInfo
        say("pages \(range.length); margins t\(after.topMargin) r\(after.rightMargin) b\(after.bottomMargin) l\(after.leftMargin)")
        say("page 1: \(view.rectForPage(1))")
        exit(0)
    }

    @objc func didRun(_ operation: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        say("done \(success)")
        exit(success ? 0 : 1)
    }
}

let arguments = CommandLine.arguments
guard arguments.count >= 4, let margin = Double(arguments[3]) else { exit(2) }
NSApplication.shared.setActivationPolicy(.prohibited)
let runner = Runner(mode: arguments[1], html: URL(fileURLWithPath: arguments[2]), margin: margin,
                    out: arguments.count > 4 ? URL(fileURLWithPath: arguments[4]) : nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { exit(3) }
NSApplication.shared.run()
```
