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
//! The operation is run modal for the window, with a delegate that is told when it is done. A
//! plain `runOperation` on a web view never ends: it writes blank pages until the disk is full.

#[cfg(target_os = "macos")]
pub use imp::{print_to_pdf, print_with_panel};

#[cfg(target_os = "macos")]
mod imp {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::sync::mpsc::Sender;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
    use objc2_foundation::{NSObject, NSObjectProtocol, NSString, NSURL};

    pub struct Done {
        finished: RefCell<Option<Sender<Result<(), String>>>>,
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
            fn did_run(&self, _operation: &AnyObject, success: Bool, _context: *mut c_void) {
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
        fn new(mtm: MainThreadMarker, finished: Sender<Result<(), String>>) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Done {
                finished: RefCell::new(Some(finished)),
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
            run_modal(mtm, &operation, &window, finished);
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
            run_modal(mtm, &operation, &window, finished);
            Ok(())
        }
    }

    /// Runs `operation` modal for `window`, with a delegate that sends `finished` its outcome.
    ///
    /// # Safety
    /// `operation` and `window` are live AppKit objects, and this is the main thread.
    unsafe fn run_modal(
        mtm: MainThreadMarker,
        operation: &AnyObject,
        window: &AnyObject,
        finished: Sender<Result<(), String>>,
    ) {
        let delegate = PrintDone::new(mtm, finished);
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
