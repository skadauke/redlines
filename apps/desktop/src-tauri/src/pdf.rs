//! Printing the window's page (`src/print.ts`, `src/print.css`) with WebKit's own print operation: File >
//! Print shows the system's dialog (`print_with_panel`), and Export as PDF writes the pages to a file
//! without any dialog (`print_to_pdf`), paginated by WebKit as the dialog would. It is WKWebView's own
//! print operation with the job set to save: the same layout that File > Print shows, which a PDF
//! made any other way (a screenshot of the page, `createPDF`) would not paginate.
//!
//! Both give the operation the same print info (`page_info`), whose margins are the page's own
//! (`@page` in print.css), an inch. WebKit lays the pages out for the paper less the print info's
//! margins, and once it has the pages' rects it writes the page's margin into the print info. A
//! print info with no margin, as Tauri's own `print` gives (it sets none, on the shared one), is laid
//! out for the whole sheet and then given the inch, so the preview of the print dialog is drawn
//! from two layouts (#1598). The PDF is not: what it holds comes from the page's own margin (the
//! same pages come of a print info with none and of one with an inch), so it was right all along.
//!
//! The dialog edits the copy that `page_info` makes, not the shared print info, so what the person
//! chooses in it (the printer, the paper, its orientation and its scale) is copied back to the shared
//! one once the dialog's print has run (`keep_choices`), and the next print, and the PDF export,
//! start from it, as they did when Tauri's `print` gave the dialog the shared one itself. The margins
//! are never copied: they are the page's.
//!
//! The operation is run modal for the window, with a delegate that is told when it is done. A
//! plain `runOperation` on a web view never ends: it writes blank pages until the disk is full.

#[cfg(target_os = "macos")]
pub use imp::{print_to_pdf, print_with_panel};

#[cfg(target_os = "macos")]
mod imp {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::sync::mpsc::Sender;

    use objc2::encode::{Encode, Encoding};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
    use objc2_foundation::{NSObject, NSObjectProtocol, NSString, NSURL};

    pub struct Done {
        finished: RefCell<Option<Sender<Result<(), String>>>>,
        /// Whether what the person chose in the dialog is kept for the next print (the dialog's).
        remember: bool,
    }

    define_class!(
        /// What the print operation tells when it has run.
        // SAFETY:
        // - The superclass NSObject does not have any subclassing requirements.
        // - `PrintDone` does not implement `Drop`.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "RedlinesPrintDone"]
        #[ivars = Done]
        struct PrintDone;

        // SAFETY: `NSObjectProtocol` has no safety requirements.
        unsafe impl NSObjectProtocol for PrintDone {}

        impl PrintDone {
            // SAFETY: the selector and its signature are those of the callback of
            // `runOperationModalForWindow:delegate:didRunSelector:contextInfo:`.
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, operation: &AnyObject, success: Bool, _context: *mut c_void) {
                if self.ivars().remember && success.as_bool() {
                    // SAFETY: the operation is the live one that is calling this, on the main thread.
                    unsafe { keep_choices(operation) };
                }
                if let Some(finished) = self.ivars().finished.borrow_mut().take() {
                    let _ = finished.send(if success.as_bool() {
                        Ok(())
                    } else {
                        Err("the page could not be printed".to_string())
                    });
                }
            }
        }
    );

    impl PrintDone {
        fn new(
            mtm: MainThreadMarker,
            finished: Sender<Result<(), String>>,
            remember: bool,
        ) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Done {
                finished: RefCell::new(Some(finished)),
                remember,
            });
            // SAFETY: NSObject's `init`.
            unsafe { msg_send![super(this), init] }
        }
    }

    /// The margin of the page, in points: an inch all round, as Word's default and the page's `@page`
    /// (print.css), which the print info must say too (see the top of this file).
    const PAGE_MARGIN: f64 = 72.0;

    /// A print info for the page: a copy of the shared one, which is the person's own settings and
    /// stays as it is (paper, orientation, printer), with the page's margin on every side.
    ///
    /// # Safety
    /// Sends messages to AppKit objects; call it on the main thread.
    unsafe fn page_info() -> Result<Retained<AnyObject>, String> {
        let class = AnyClass::get(c"NSPrintInfo").ok_or("no print info")?;
        // SAFETY: `sharedPrintInfo` and `copy` are class and instance methods of NSPrintInfo.
        let shared: *mut AnyObject = unsafe { msg_send![class, sharedPrintInfo] };
        let info: Option<Retained<AnyObject>> = unsafe { msg_send![shared, copy] };
        let info = info.ok_or("no print info")?;
        unsafe {
            let _: () = msg_send![&*info, setTopMargin: PAGE_MARGIN];
            let _: () = msg_send![&*info, setBottomMargin: PAGE_MARGIN];
            let _: () = msg_send![&*info, setLeftMargin: PAGE_MARGIN];
            let _: () = msg_send![&*info, setRightMargin: PAGE_MARGIN];
            let _: () = msg_send![&*info, setVerticallyCentered: Bool::NO];
        }
        Ok(info)
    }

    /// An `NSSize`: the paper's width and height, in points.
    #[repr(C)]
    #[derive(Clone, Copy, Debug, PartialEq)]
    struct Size {
        width: f64,
        height: f64,
    }

    // SAFETY: the layout and the encoding of `CGSize`, which `NSSize` is on a 64-bit Mac.
    unsafe impl Encode for Size {
        const ENCODING: Encoding =
            Encoding::Struct("CGSize", &[Encoding::Double, Encoding::Double]);
    }

    /// Copies what a person chooses in the print dialog, the printer, the paper, its orientation and
    /// its scale, from the print info `from` to `to`; never the margins, which are the page's
    /// (`page_info`), nor the job (what it is saved as, where it goes).
    ///
    /// # Safety
    /// Both are live NSPrintInfo objects; call it on the main thread.
    unsafe fn copy_choices(from: &AnyObject, to: &AnyObject) {
        // SAFETY: NSPrintInfo's accessors and setters. The printer comes first, which has its own
        // papers, then the paper by name and by size, and the orientation after the size.
        unsafe {
            let printer: Option<Retained<AnyObject>> = msg_send![from, printer];
            if let Some(printer) = printer {
                let _: () = msg_send![to, setPrinter: &*printer];
            }
            let name: Option<Retained<NSString>> = msg_send![from, paperName];
            if let Some(name) = name {
                let _: () = msg_send![to, setPaperName: &*name];
            }
            let size: Size = msg_send![from, paperSize];
            let _: () = msg_send![to, setPaperSize: size];
            let orientation: isize = msg_send![from, orientation];
            let _: () = msg_send![to, setOrientation: orientation];
            let scale: f64 = msg_send![from, scalingFactor];
            let _: () = msg_send![to, setScalingFactor: scale];
        }
    }

    /// Keeps what the person chose in the dialog that `operation` ran: its print info's choices are
    /// copied to the shared print info.
    ///
    /// # Safety
    /// `operation` is a live NSPrintOperation; call it on the main thread.
    unsafe fn keep_choices(operation: &AnyObject) {
        // SAFETY: `printInfo` and `sharedPrintInfo` are NSPrintOperation's and NSPrintInfo's.
        unsafe {
            let chosen: Option<Retained<AnyObject>> = msg_send![operation, printInfo];
            let Some(class) = AnyClass::get(c"NSPrintInfo") else {
                return;
            };
            let shared: Option<Retained<AnyObject>> = msg_send![class, sharedPrintInfo];
            if let (Some(chosen), Some(shared)) = (chosen, shared) {
                copy_choices(&chosen, &shared);
            }
        }
    }

    /// Starts printing the page of the web view `webview` (a `WKWebView`) to the PDF file at
    /// `path`, on the main thread. The operation runs on after this returns, and `finished` is
    /// sent its outcome, with the file written.
    pub fn print_to_pdf(
        webview: *mut c_void,
        path: &str,
        finished: Sender<Result<(), String>>,
    ) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        // SAFETY: `webview` is the window's live WKWebView, and this runs on the main thread (the
        // closure of `with_webview`). Every message below is to an AppKit object that is alive here.
        unsafe {
            let web_view: &AnyObject = (webview as *const AnyObject)
                .as_ref()
                .ok_or("the window has no page")?;
            let window: Option<Retained<AnyObject>> = msg_send![web_view, window];
            let window = window.ok_or("the page has no window")?;
            let info = page_info()?;
            let url = NSURL::fileURLWithPath(&NSString::from_str(path));
            let disposition = NSString::from_str("NSPrintSaveJob");
            let dictionary: *mut AnyObject = msg_send![&*info, dictionary];
            let key = NSString::from_str("NSJobSavingURL");
            let _: () = msg_send![dictionary, setObject: &*url, forKey: &*key];
            let _: () = msg_send![&*info, setJobDisposition: &*disposition];
            let operation: Option<Retained<AnyObject>> =
                msg_send![web_view, printOperationWithPrintInfo: &*info];
            let operation = operation.ok_or("the page can't be printed")?;
            let _: () = msg_send![&*operation, setShowsPrintPanel: Bool::NO];
            let _: () = msg_send![&*operation, setShowsProgressPanel: Bool::NO];
            run_modal(mtm, &operation, &window, finished, false);
            Ok(())
        }
    }

    /// Opens the print dialog for the page of the web view `webview` (a `WKWebView`), as a sheet of
    /// its window, on the main thread. It returns once the dialog is asked for: the print goes on by
    /// itself, on a thread of its own once the dialog is done with, as Tauri's own `print` has it.
    pub fn print_with_panel(webview: *mut c_void) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
        // SAFETY: as `print_to_pdf`'s.
        unsafe {
            let web_view: &AnyObject = (webview as *const AnyObject)
                .as_ref()
                .ok_or("the window has no page")?;
            let window: Option<Retained<AnyObject>> = msg_send![web_view, window];
            let window = window.ok_or("the page has no window")?;
            let info = page_info()?;
            let operation: Option<Retained<AnyObject>> =
                msg_send![web_view, printOperationWithPrintInfo: &*info];
            let operation = operation.ok_or("the page can't be printed")?;
            let _: () = msg_send![&*operation, setCanSpawnSeparateThread: Bool::YES];
            // Nobody waits for the outcome of a dialog: the receiver is dropped, and the delegate's
            // send finds that out and says nothing.
            let (finished, _) = std::sync::mpsc::channel();
            run_modal(mtm, &operation, &window, finished, true);
            Ok(())
        }
    }

    /// Runs `operation` modal for `window`, with a delegate that sends `finished` its outcome, and
    /// that keeps what the person chose (`keep_choices`) where `remember` says so.
    ///
    /// # Safety
    /// `operation` and `window` are live AppKit objects, and this is the main thread.
    unsafe fn run_modal(
        mtm: MainThreadMarker,
        operation: &AnyObject,
        window: &AnyObject,
        finished: Sender<Result<(), String>>,
        remember: bool,
    ) {
        let delegate = PrintDone::new(mtm, finished, remember);
        // The operation doesn't keep its delegate: it is leaked, one small object per print.
        let kept = Retained::into_raw(delegate);
        // SAFETY: `runOperationModalForWindow:delegate:didRunSelector:contextInfo:` is
        // NSPrintOperation's, and the selector is `PrintDone`'s.
        let _: () = unsafe {
            msg_send![
                operation,
                runOperationModalForWindow: window,
                delegate: kept,
                didRunSelector: sel!(printOperationDidRun:success:contextInfo:),
                contextInfo: std::ptr::null_mut::<c_void>()
            ]
        };
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn margins(info: &AnyObject) -> [f64; 4] {
            // SAFETY: NSPrintInfo's accessors.
            unsafe {
                [
                    msg_send![info, topMargin],
                    msg_send![info, rightMargin],
                    msg_send![info, bottomMargin],
                    msg_send![info, leftMargin],
                ]
            }
        }

        #[test]
        fn the_dialogs_choices_are_copied_for_the_next_print_but_the_margins_are_not() {
            // SAFETY: AppKit's print info, copied and read; nothing here needs a window.
            unsafe {
                // What a person does in the dialog: A4 (landscape), at four fifths.
                let chosen = page_info().unwrap();
                let a4 = Size {
                    width: 595.0,
                    height: 842.0,
                };
                let _: () = msg_send![&*chosen, setPaperSize: a4];
                let _: () = msg_send![&*chosen, setOrientation: 1isize];
                let _: () = msg_send![&*chosen, setScalingFactor: 0.8f64];
                // The print info it is kept in (a copy, so that the process's own stays as it was),
                // as another paper, portrait, whole, with margins of its own.
                let class = AnyClass::get(c"NSPrintInfo").unwrap();
                let shared: *mut AnyObject = msg_send![class, sharedPrintInfo];
                let kept: Retained<AnyObject> = msg_send![shared, copy];
                let letter = Size {
                    width: 612.0,
                    height: 792.0,
                };
                let _: () = msg_send![&*kept, setPaperSize: letter];
                let _: () = msg_send![&*kept, setOrientation: 0isize];
                let _: () = msg_send![&*kept, setScalingFactor: 1.0f64];
                let _: () = msg_send![&*kept, setTopMargin: 10.0f64];
                let _: () = msg_send![&*kept, setRightMargin: 11.0f64];
                let _: () = msg_send![&*kept, setBottomMargin: 12.0f64];
                let _: () = msg_send![&*kept, setLeftMargin: 13.0f64];
                let own = margins(&kept);

                copy_choices(&chosen, &kept);

                let paper = |info: &AnyObject| -> Size { msg_send![info, paperSize] };
                let orientation = |info: &AnyObject| -> isize { msg_send![info, orientation] };
                let scale = |info: &AnyObject| -> f64 { msg_send![info, scalingFactor] };
                assert_eq!(paper(&kept), paper(&chosen));
                assert_eq!(orientation(&kept), 1);
                assert_eq!(scale(&kept), 0.8);
                // The margins are the page's, which the kept print info never has.
                assert_eq!(margins(&kept), own);
                assert_ne!(margins(&chosen), margins(&kept));
            }
        }

        #[test]
        fn the_page_info_has_the_pages_margin_and_leaves_the_shared_one_as_it_was() {
            // SAFETY: AppKit's print info, read and copied; nothing here needs a window.
            unsafe {
                let class = AnyClass::get(c"NSPrintInfo").unwrap();
                let shared: *mut AnyObject = msg_send![class, sharedPrintInfo];
                let before = margins(&*shared);
                let info = page_info().unwrap();
                assert_eq!(margins(&info), [PAGE_MARGIN; 4]);
                let centered: Bool = msg_send![&*info, isVerticallyCentered];
                assert!(!centered.as_bool());
                // A copy: the person's own settings are the shared print info's, and stay theirs.
                assert_eq!(margins(&*shared), before);
            }
        }
    }
}
