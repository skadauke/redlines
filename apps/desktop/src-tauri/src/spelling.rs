//! Spell checking while typing, on the Mac (design §6.4: the platform's spellcheck, on by default
//! in the app).
//!
//! WebKit checks spelling as the person types only while its switch for the whole app is on: the
//! switch that Safari's Edit › Spelling and Grammar › Check Spelling While Typing turns, which WebKit
//! reads from the app's defaults (`WebContinuousSpellCheckingEnabled`), once, no later than the
//! first web view. A missing key is off, and nothing in Tauri or its web views sets it. The
//! `spellcheck` attribute, which Preferences › Editor › Spell check sets on the document, only says
//! what is checked while the switch is on.
//!
//! So the app registers the switch as on, first thing at launch. A registered default is never
//! saved, and a value in the app's own defaults wins over it: turning the switch off in a field's
//! context menu (Spelling and Grammar › Check Spelling While Typing) saves one, which the next
//! launches keep, as in Safari. The web views of other platforms don't read the Mac's defaults, and
//! nothing is registered there.
//!
//! A word ended with Return gets the system's correction, which WebKit never makes (the editor
//! handles the key itself): `correct_word` asks `NSSpellChecker` for it, for the editor to make.
//!
//! The document is checked by the editor, not by WebKit (#1391): the page sends the prose of the
//! blocks in view to `spelling_check`, which asks `NSSpellChecker` for the misspelled words, with
//! their guesses, and the grammar mistakes, with what is wrong and the corrections, and the editor
//! underlines them itself, so that the underlines move with the text. The document's own
//! `spellcheck` attribute is off, so WebKit checks only the other fields (a comment box, the find
//! bar), as the switch above lets it. `spelling_learn` adds a word to the person's dictionary, as
//! Learn Spelling does; Ignore Spelling is the editor's own. Off the Mac, `spelling_check` answers
//! nothing, and the page uses its bundled dictionary instead (docs/platforms.md).

// The query and the choice are the same everywhere and tested everywhere, but only the Mac's
// checker uses them: elsewhere the command answers nothing.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

/// What the checker is asked: the context and the word as one text, and where the word is in it,
/// in UTF-16 units, which is how `NSString` counts.
#[derive(Debug, PartialEq, Eq)]
pub struct Query {
    pub text: String,
    pub start: usize,
    pub len: usize,
}

/// How much of the block before the word the checker reads, in characters: its language, and
/// nothing a paragraph further back would add.
const CONTEXT_CHARS: usize = 500;

/// The most characters of a word the checker is asked about, or the dictionary is given: a run of
/// letters longer than any word is no word.
const MAX_WORD_CHARS: usize = 100;

/// Whether `word` is one the editor may ask about: letters, with an apostrophe inside, and no more
/// than `MAX_WORD_CHARS`. Anything else is left unsaid, so that no one is sent whatever text a page
/// sends.
fn is_word(word: &str) -> bool {
    if word.chars().count() > MAX_WORD_CHARS {
        return false;
    }
    let mut chars = word.chars().peekable();
    let mut previous_letter = false;
    let mut any = false;
    while let Some(c) = chars.next() {
        if c.is_alphabetic() {
            previous_letter = true;
            any = true;
        } else if matches!(c, '\'' | '\u{2019}') && previous_letter && chars.peek().is_some() {
            previous_letter = false;
        } else {
            return false;
        }
    }
    any && previous_letter
}

/// The text to check and the word's range in it, or None when `word` is no word.
pub fn query(word: &str, before: &str) -> Option<Query> {
    if !is_word(word) {
        return None;
    }
    // The last characters of the context, from a character boundary.
    let skip = before.chars().count().saturating_sub(CONTEXT_CHARS);
    let context: String = before.chars().skip(skip).collect();
    let start = context.encode_utf16().count();
    Some(Query {
        len: word.encode_utf16().count(),
        text: context + word,
        start,
    })
}

/// What the checker found over the text, in UTF-16 units.
#[derive(Debug, PartialEq, Eq)]
pub enum Found {
    /// A correction of the range, with its text: what the checker replaces on its own, as `i`
    /// with `I`.
    Correction {
        start: usize,
        len: usize,
        text: String,
    },
    /// A misspelled range, whose correction the checker gives when asked for that range.
    Misspelled { start: usize, len: usize },
}

/// The correction of the word: the checker's own for exactly its range, which differs from the
/// word, or, for a range it found misspelled exactly there, what `suggest` says of that range.
pub fn choose(
    query: &Query,
    found: impl IntoIterator<Item = Found>,
    suggest: impl FnOnce(&Query) -> Option<String>,
) -> Option<String> {
    let word = String::from_utf16(
        &query
            .text
            .encode_utf16()
            .skip(query.start)
            .take(query.len)
            .collect::<Vec<_>>(),
    )
    .ok()?;
    let mut misspelled = false;
    for item in found {
        match item {
            Found::Correction { start, len, text }
                if start == query.start && len == query.len && !text.is_empty() && text != word =>
            {
                return Some(text);
            }
            Found::Misspelled { start, len } if start == query.start && len == query.len => {
                misspelled = true;
            }
            _ => {}
        }
    }
    misspelled
        .then(|| suggest(query))
        .flatten()
        .filter(|text| !text.is_empty() && *text != word)
}

/// The correction of `word`, or None: for a word, while corrections are `enabled` (the system's
/// "Correct spelling automatically"), by `check`, which gets the query, and `suggest`.
pub fn correction(
    enabled: impl FnOnce() -> bool,
    word: &str,
    before: &str,
    check: impl FnOnce(&Query) -> Vec<Found>,
    suggest: impl FnOnce(&Query) -> Option<String>,
) -> Option<String> {
    let query = query(word, before)?;
    if !enabled() {
        return None;
    }
    choose(&query, check(&query), suggest)
}

/// The most suggestions offered for a word: a handful, as the Mac's own menu shows.
const MAX_SUGGESTIONS: usize = 5;

/// The most texts one check reads, and the longest text it reads, in UTF-16 units: a page can't
/// keep the checker, which runs on the main thread, busy for long.
const MAX_TEXTS: usize = 100;
const MAX_TEXT_UNITS: usize = 20_000;

/// What the checker found over a text, in UTF-16 units: a misspelled word, or a grammar mistake.
#[derive(Debug, PartialEq, Eq)]
pub enum Checked {
    Misspelled {
        start: usize,
        len: usize,
    },
    Grammar {
        start: usize,
        len: usize,
        message: String,
        corrections: Vec<String>,
    },
}

/// A word or a stretch to underline, as the page reads it (`SpellingIssue` in the editor). A
/// misspelled word comes without its guesses, which are slow to work out: the page asks for them
/// apart, word by word (`spelling_guesses`).
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Issue {
    pub from: usize,
    pub to: usize,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suggestions: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// How long one check may take: the texts it hasn't reached by then are left for the page to ask
/// about again.
const CHECK_BUDGET: std::time::Duration = std::time::Duration::from_millis(150);

/// The issues of each of `texts`, in order, as `check` finds them, until `budget` has passed since
/// the first: at least one text is checked, and the rest wait for the next call.
pub fn check_within(
    texts: &[String],
    budget: std::time::Duration,
    now: impl Fn() -> std::time::Instant,
    mut check: impl FnMut(&str) -> Vec<Issue>,
) -> Vec<Vec<Issue>> {
    let started = now();
    let mut checked = Vec::new();
    for text in texts.iter().take(MAX_TEXTS) {
        if !checked.is_empty() && now().duration_since(started) >= budget {
            break;
        }
        checked.push(if text.encode_utf16().count() > MAX_TEXT_UNITS {
            Vec::new()
        } else {
            check(text)
        });
    }
    checked
}

/// The text of `start`–`start + len` in UTF-16 units of `text`, or None outside it.
fn units_of(text: &[u16], start: usize, len: usize) -> Option<String> {
    let end = start.checked_add(len)?;
    String::from_utf16(text.get(start..end)?).ok()
}

/// What `offered` keeps: not the flagged text itself, nothing empty or repeated, and a handful.
fn kept(flagged: &str, offered: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    for text in offered {
        if kept.len() == MAX_SUGGESTIONS {
            break;
        }
        if !text.is_empty() && text != flagged && !kept.contains(&text) {
            kept.push(text);
        }
    }
    kept
}

/// The issues of `text` from what the checker found in it: each misspelled word, whose guesses are
/// asked for apart, and each grammar mistake with its corrections. Ranges outside the text, or
/// empty, are left out.
pub fn issues_of(text: &str, found: Vec<Checked>) -> Vec<Issue> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut issues = Vec::new();
    for item in found {
        match item {
            Checked::Misspelled { start, len } => {
                if units_of(&units, start, len).is_none_or(|w| w.is_empty()) {
                    continue;
                }
                issues.push(Issue {
                    from: start,
                    to: start + len,
                    kind: "spelling",
                    suggestions: None,
                    message: None,
                });
            }
            Checked::Grammar {
                start,
                len,
                message,
                corrections,
            } => {
                let Some(flagged) = units_of(&units, start, len).filter(|w| !w.is_empty()) else {
                    continue;
                };
                issues.push(Issue {
                    from: start,
                    to: start + len,
                    kind: "grammar",
                    suggestions: Some(kept(&flagged, corrections)),
                    message: Some(message).filter(|m| !m.is_empty()),
                });
            }
        }
    }
    issues
}

/// The spell document tags of the windows, one for each window's life: the checker keeps what it
/// learns about a document, such as the words ignored, under its tag, so that repeated calls for a
/// window agree with each other. (WebKit's own tag for the page can't be reached from here, so
/// words ignored through the page's context menu are not among them.)
#[derive(Default)]
pub struct Tags {
    by_window: std::collections::HashMap<String, isize>,
}

impl Tags {
    /// The window's tag, made by `make` the first time.
    pub fn of(&mut self, window: &str, make: impl FnOnce() -> isize) -> isize {
        *self
            .by_window
            .entry(window.to_string())
            .or_insert_with(make)
    }

    /// Forgets the window's tag, and gives it for the checker to close.
    pub fn forget(&mut self, window: &str) -> Option<isize> {
        self.by_window.remove(window)
    }
}

/// A window has closed: its spell document is closed too.
pub fn window_closed(window: &str) {
    #[cfg(target_os = "macos")]
    macos::window_closed(window);
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// The system's correction of `word`, which a Return, a space or punctuation ended (`before` is
/// the block's text up to it): its autocorrection, or the person's text replacement for it. Or
/// nothing: not a word, no correction, or both off in System Settings. A plain function command, which Tauri runs on the main thread, where AppKit's spell
/// checker is meant to be used. Elsewhere it answers nothing.
#[tauri::command]
pub fn correct_word(window: tauri::WebviewWindow, word: String, before: String) -> Option<String> {
    correct_word_in(window.label(), &word, &before)
}

/// `correct_word` for the window labelled `window`, whose spell document it uses.
fn correct_word_in(window: &str, word: &str, before: &str) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let tag = macos::tag_of(window);
        correction(
            macos::automatic_correction_enabled,
            word,
            before,
            |query| macos::check(query, tag),
            |query| macos::suggest(query, tag),
        )
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, word, before);
        None
    }
}

/// The misspelled words and grammar mistakes of each of `texts`, the prose of a block each, from
/// the system's checker: the editor underlines them (#1391). Run off the main thread (`async`), so
/// that a check never holds the app's windows up, and for `CHECK_BUDGET` at most: it answers the
/// texts it reached, and the page asks about the rest again. Elsewhere it answers nothing, and the
/// page checks with its own dictionary.
#[tauri::command(async)]
pub fn spelling_check(window: tauri::WebviewWindow, texts: Vec<String>) -> Option<Vec<Vec<Issue>>> {
    check_in(window.label(), &texts)
}

/// `spelling_check` for the window labelled `window`, whose spell document it uses.
fn check_in(window: &str, texts: &[String]) -> Option<Vec<Vec<Issue>>> {
    #[cfg(target_os = "macos")]
    {
        let tag = macos::tag_of(window);
        Some(check_within(
            texts,
            CHECK_BUDGET,
            std::time::Instant::now,
            |text| issues_of(text, macos::find(text, tag)),
        ))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, texts, CHECK_BUDGET);
        None
    }
}

/// The system checker's guesses for a misspelled `word`, best first, without the word itself and
/// at most a handful; `before` is the block's text up to it, for its language. Asked word by word,
/// as the page needs them, and off the main thread. None for what is no word, and elsewhere.
#[tauri::command(async)]
pub fn spelling_guesses(
    window: tauri::WebviewWindow,
    word: String,
    before: String,
) -> Option<Vec<String>> {
    guesses_in(window.label(), &word, &before)
}

/// `spelling_guesses` for the window labelled `window`, whose spell document it uses.
fn guesses_in(window: &str, word: &str, before: &str) -> Option<Vec<String>> {
    let query = query(word, before)?;
    #[cfg(target_os = "macos")]
    {
        let tag = macos::tag_of(window);
        Some(kept(
            word,
            macos::guesses_at(&query.text, query.start, query.len, tag),
        ))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, query);
        None
    }
}

/// Whether the system's "Add period with double-space" is on (System Settings › Keyboard › Text
/// Input), which WebKit followed while it checked the document's spelling: the editor makes the
/// period itself now (#1440). Asked when a window starts and when it takes the focus. Elsewhere,
/// off.
#[tauri::command]
pub fn period_substitution() -> bool {
    #[cfg(target_os = "macos")]
    {
        objc2_app_kit::NSSpellChecker::isAutomaticPeriodSubstitutionEnabled()
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// The event that tells every window a word was learned, so that each takes its underline away
/// and asks about it no more (`src/system-spelling.ts`). Its payload is the word.
pub const LEARNED_EVENT: &str = "spelling-learned";

/// Adds `word` to the person's dictionary, so that no app flags it again: the menu's Learn
/// Spelling. Only a word is learned: nothing else a page sends goes into the dictionary. Every
/// window is told, as the word is spelled right in each of them now.
#[tauri::command]
pub fn spelling_learn(app: tauri::AppHandle, word: String) {
    if !is_word(&word) {
        return;
    }
    #[cfg(target_os = "macos")]
    macos::learn(&word);
    use tauri::Emitter;
    if let Err(error) = app.emit(LEARNED_EVENT, &word) {
        eprintln!("Could not tell the windows a word was learned: {error}");
    }
}

/// Registers the switch as on. First thing in `run`, before the app is built: WebKit reads it once,
/// no later than the first web view, and the first window opens in `setup`.
pub fn register_defaults() {
    #[cfg(target_os = "macos")]
    macos::register_defaults();
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::NSSpellChecker;
    use objc2_foundation::{
        NSDictionary, NSNumber, NSRange, NSString, NSTextCheckingType, NSUserDefaults,
    };
    use std::sync::Mutex;

    /// The defaults key WebKit reads its switch from.
    pub const CHECK_SPELLING_WHILE_TYPING: &str = "WebContinuousSpellCheckingEnabled";

    /// The defaults the app registers: the switch, on, as the number WebKit reads with
    /// `boolForKey:`.
    pub fn defaults() -> Retained<NSDictionary<NSString, AnyObject>> {
        let key = NSString::from_str(CHECK_SPELLING_WHILE_TYPING);
        let on = NSNumber::new_bool(true);
        let on: &AnyObject = &on;
        NSDictionary::from_slices(&[&*key], &[on])
    }

    static TAGS: Mutex<Option<super::Tags>> = Mutex::new(None);

    /// The window's spell document tag, made when it first asks.
    pub fn tag_of(window: &str) -> isize {
        let mut tags = TAGS.lock().unwrap_or_else(|e| e.into_inner());
        tags.get_or_insert_with(Default::default)
            .of(window, NSSpellChecker::uniqueSpellDocumentTag)
    }

    /// Closes the window's spell document, if it had one.
    pub fn window_closed(window: &str) {
        let forgotten = TAGS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_mut()
            .and_then(|tags| tags.forget(window));
        if let Some(tag) = forgotten {
            NSSpellChecker::sharedSpellChecker().closeSpellDocumentWithTag(tag);
        }
    }

    /// Whether the system makes either correction as you type: "Correct spelling automatically",
    /// or the text replacements of System Settings › Keyboard (#1440). WebKit made them while it
    /// checked the document, which it no longer does; the editor asks here instead.
    pub fn automatic_correction_enabled() -> bool {
        NSSpellChecker::isAutomaticSpellingCorrectionEnabled()
            || NSSpellChecker::isAutomaticTextReplacementEnabled()
    }

    /// What the shared spell checker finds in the query's text, as the system's settings allow:
    /// the corrections it makes on its own (`NSTextCheckingTypeCorrection`) and the misspelled
    /// words, whose correction `suggest` gives, while "Correct spelling automatically" is on; and
    /// the person's text replacements (`NSTextCheckingTypeReplacement`), while they are on.
    pub fn check(query: &super::Query, tag: isize) -> Vec<super::Found> {
        let checker = NSSpellChecker::sharedSpellChecker();
        let text = NSString::from_str(&query.text);
        let range = NSRange::new(0, text.length());
        let mut types = 0;
        if NSSpellChecker::isAutomaticSpellingCorrectionEnabled() {
            types |= NSTextCheckingType::Correction.0 | NSTextCheckingType::Spelling.0;
        }
        if NSSpellChecker::isAutomaticTextReplacementEnabled() {
            types |= NSTextCheckingType::Replacement.0;
        }
        if types == 0 {
            return Vec::new();
        }
        // SAFETY: the options are none and the orthography and word count are none and null: the
        // arguments the method documents as optional.
        let results = unsafe {
            checker.checkString_range_types_options_inSpellDocumentWithTag_orthography_wordCount(
                &text,
                range,
                types,
                None,
                tag,
                None,
                std::ptr::null_mut(),
            )
        };
        results
            .iter()
            .filter_map(|result| {
                let at = result.range();
                let (start, len) = (at.location, at.length);
                match result.resultType() {
                    NSTextCheckingType::Correction | NSTextCheckingType::Replacement => {
                        Some(super::Found::Correction {
                            start,
                            len,
                            text: result.replacementString()?.to_string(),
                        })
                    }
                    NSTextCheckingType::Spelling => Some(super::Found::Misspelled { start, len }),
                    _ => None,
                }
            })
            .collect()
    }

    /// The correction the checker proposes for the misspelled word: the one that autocorrection
    /// makes, which `checkString` leaves out of its results.
    pub fn suggest(query: &super::Query, tag: isize) -> Option<String> {
        let checker = NSSpellChecker::sharedSpellChecker();
        let text = NSString::from_str(&query.text);
        let correction = checker.correctionForWordRange_inString_language_inSpellDocumentWithTag(
            NSRange::new(query.start, query.len),
            &text,
            &checker.language(),
            tag,
        );
        correction.map(|text| text.to_string())
    }

    /// The checker's guesses for the word at `start`–`start + len` of `text`, best first.
    pub fn guesses_at(text: &str, start: usize, len: usize, tag: isize) -> Vec<String> {
        let checker = NSSpellChecker::sharedSpellChecker();
        let text = NSString::from_str(text);
        checker
            .guessesForWordRange_inString_language_inSpellDocumentWithTag(
                NSRange::new(start, len),
                &text,
                Some(&checker.language()),
                tag,
            )
            .map(|guesses| guesses.iter().map(|guess| guess.to_string()).collect())
            .unwrap_or_default()
    }

    /// The misspelled words and the grammar mistakes the shared spell checker finds in `text`. A
    /// grammar result is a sentence, and each of its details a mistake in it, whose range is from
    /// the sentence's start.
    pub fn find(text: &str, tag: isize) -> Vec<super::Checked> {
        use objc2_foundation::{
            NSArray, NSGrammarCorrections, NSGrammarRange, NSGrammarUserDescription, NSValue,
        };
        let checker = NSSpellChecker::sharedSpellChecker();
        let string = NSString::from_str(text);
        let range = NSRange::new(0, string.length());
        let types = NSTextCheckingType::Spelling.0 | NSTextCheckingType::Grammar.0;
        // SAFETY: the options are none and the orthography and word count are none and null: the
        // arguments the method documents as optional.
        let results = unsafe {
            checker.checkString_range_types_options_inSpellDocumentWithTag_orthography_wordCount(
                &string,
                range,
                types,
                None,
                tag,
                None,
                std::ptr::null_mut(),
            )
        };
        let mut found = Vec::new();
        for result in results.iter() {
            let at = result.range();
            match result.resultType() {
                NSTextCheckingType::Spelling => found.push(super::Checked::Misspelled {
                    start: at.location,
                    len: at.length,
                }),
                NSTextCheckingType::Grammar => {
                    let Some(details) = result.grammarDetails() else {
                        continue;
                    };
                    for detail in details.iter() {
                        // SAFETY: constants of Foundation's, there before any code of the app's.
                        let (range_key, said_key, fixes_key) = unsafe {
                            (
                                NSGrammarRange,
                                NSGrammarUserDescription,
                                NSGrammarCorrections,
                            )
                        };
                        let Some(range) = detail
                            .objectForKey(range_key)
                            .and_then(|value| value.downcast::<NSValue>().ok())
                            .and_then(|value| value.get_range())
                        else {
                            continue;
                        };
                        let message = detail
                            .objectForKey(said_key)
                            .and_then(|value| value.downcast::<NSString>().ok())
                            .map(|said| said.to_string())
                            .unwrap_or_default();
                        let corrections = detail
                            .objectForKey(fixes_key)
                            .and_then(|value| value.downcast::<NSArray>().ok())
                            .map(|fixes| {
                                fixes
                                    .iter()
                                    .filter_map(|fix| fix.downcast::<NSString>().ok())
                                    .map(|fix| fix.to_string())
                                    .collect()
                            })
                            .unwrap_or_default();
                        found.push(super::Checked::Grammar {
                            start: at.location + range.location,
                            len: range.length,
                            message,
                            corrections,
                        });
                    }
                }
                _ => {}
            }
        }
        found
    }

    /// Adds the word to the person's dictionary.
    pub fn learn(word: &str) {
        NSSpellChecker::sharedSpellChecker().learnWord(&NSString::from_str(word));
    }

    /// Adds the defaults to the registration domain, which keeps what was registered there before.
    pub fn register_defaults() {
        // SAFETY: the dictionary holds property list objects alone, a string and a number, which is
        // what the registration domain takes.
        unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults()) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_word_is_asked_about() {
        for word in ["teh", "Teh", "don't", "don\u{2019}t", "caf\u{e9}", "a"] {
            assert!(query(word, "").is_some(), "{word:?} is a word");
        }
        for word in [
            "", "12", "teh1", "a b", "'tis", "dont'", "a\nb", "x.y", "(teh)", "-",
        ] {
            assert!(query(word, "").is_none(), "{word:?} is no word");
        }
    }

    #[test]
    fn a_run_of_letters_longer_than_any_word_is_no_word() {
        assert!(query(&"a".repeat(MAX_WORD_CHARS), "").is_some());
        assert!(query(&"a".repeat(MAX_WORD_CHARS + 1), "").is_none());
        assert!(!is_word(&"é".repeat(MAX_WORD_CHARS + 1)));
    }

    #[test]
    fn the_range_is_the_word_after_the_context_in_utf16_units() {
        let asked = query("teh", "Hello \u{1f600} ").unwrap();
        assert_eq!(asked.text, "Hello \u{1f600} teh");
        // The emoji takes two units.
        assert_eq!((asked.start, asked.len), (9, 3));
        assert_eq!(
            query("caf\u{e9}", "").unwrap(),
            Query {
                text: "caf\u{e9}".into(),
                start: 0,
                len: 4
            }
        );
    }

    #[test]
    fn the_context_is_cut_from_a_character_boundary() {
        let before = "\u{e9}".repeat(CONTEXT_CHARS + 20);
        let asked = query("teh", &before).unwrap();
        assert_eq!(asked.start, CONTEXT_CHARS);
        assert_eq!(asked.text.chars().count(), CONTEXT_CHARS + 3);
    }

    fn correction_at(start: usize, len: usize, text: &str) -> Found {
        Found::Correction {
            start,
            len,
            text: text.to_string(),
        }
    }

    fn no_suggestion(_: &Query) -> Option<String> {
        panic!("the checker is asked for a suggestion");
    }

    #[test]
    fn the_answer_is_the_correction_whose_range_is_the_word() {
        let asked = query("i", "Then ").unwrap();
        let found = vec![correction_at(0, 4, "Than"), correction_at(5, 1, "I")];
        assert_eq!(choose(&asked, found, no_suggestion), Some("I".to_string()));
    }

    #[test]
    fn a_correction_of_other_text_or_of_a_part_of_the_word_is_no_answer() {
        let asked = query("teh", "Hello ").unwrap();
        let none = |found| choose(&asked, found, no_suggestion);
        assert_eq!(none(vec![correction_at(0, 5, "Hullo")]), None);
        assert_eq!(none(vec![correction_at(6, 2, "th")]), None);
        assert_eq!(none(vec![correction_at(5, 4, "the")]), None);
        assert_eq!(none(vec![]), None);
        // A "correction" that is the word, or nothing.
        assert_eq!(none(vec![correction_at(6, 3, "teh")]), None);
        assert_eq!(none(vec![correction_at(6, 3, "")]), None);
    }

    #[test]
    fn a_misspelled_word_is_corrected_as_the_checker_suggests() {
        let asked = query("recieving", "I am ").unwrap();
        let found = vec![Found::Misspelled { start: 5, len: 9 }];
        let answer = choose(&asked, found, |q| {
            assert_eq!((q.start, q.len), (5, 9));
            Some("receiving".to_string())
        });
        assert_eq!(answer, Some("receiving".to_string()));
    }

    #[test]
    fn another_misspelled_word_is_not_asked_for() {
        let asked = query("recieving", "I am wierd and ").unwrap();
        let found = vec![
            Found::Misspelled { start: 5, len: 5 },
            Found::Misspelled { start: 20, len: 3 },
        ];
        assert_eq!(choose(&asked, found, no_suggestion), None);
    }

    #[test]
    fn a_suggestion_that_is_nothing_or_the_word_is_no_answer() {
        let asked = query("hte", "").unwrap();
        let found = || vec![Found::Misspelled { start: 0, len: 3 }];
        assert_eq!(choose(&asked, found(), |_| None), None);
        assert_eq!(choose(&asked, found(), |_| Some(String::new())), None);
        assert_eq!(choose(&asked, found(), |_| Some("hte".to_string())), None);
    }

    #[test]
    fn a_window_keeps_its_tag_until_it_closes() {
        let mut tags = Tags::default();
        let mut next = 10;
        let mut make = || {
            next += 1;
            next
        };
        let a = tags.of("doc-1", &mut make);
        assert_eq!(tags.of("doc-1", &mut make), a);
        let b = tags.of("doc-2", &mut make);
        assert_ne!(a, b);
        assert_eq!(tags.forget("doc-1"), Some(a));
        assert_eq!(tags.forget("doc-1"), None);
        // A window that opens again under the name has a tag of its own.
        assert_ne!(tags.of("doc-1", &mut make), a);
        assert_eq!(tags.of("doc-2", &mut make), b);
    }

    #[test]
    fn nothing_is_asked_while_corrections_are_off() {
        let answer = correction(
            || false,
            "teh",
            "Hello ",
            |_| panic!("the checker is asked with corrections off"),
            no_suggestion,
        );
        assert_eq!(answer, None);
    }

    #[test]
    fn nothing_is_asked_about_what_is_no_word() {
        let answer = correction(
            || panic!("the setting is read for no word"),
            "12",
            "Chapter ",
            |_| panic!("the checker is asked about no word"),
            no_suggestion,
        );
        assert_eq!(answer, None);
    }

    #[test]
    fn a_word_with_corrections_on_is_answered_from_the_checker() {
        let answer = correction(
            || true,
            "teh",
            "Hello ",
            |asked| {
                assert_eq!(asked.text, "Hello teh");
                vec![correction_at(asked.start, asked.len, "the")]
            },
            no_suggestion,
        );
        assert_eq!(answer, Some("the".to_string()));
    }

    #[test]
    fn a_misspelled_word_is_flagged_without_guesses_which_are_asked_for_apart() {
        let issues = issues_of(
            "I saw teh cat",
            vec![Checked::Misspelled { start: 6, len: 3 }],
        );
        assert_eq!(
            issues,
            vec![Issue {
                from: 6,
                to: 9,
                kind: "spelling",
                suggestions: None,
                message: None,
            }]
        );
    }

    #[test]
    fn the_word_itself_and_what_is_empty_or_repeated_are_left_out_of_a_handful() {
        let offered =
            ["teh", "", "the", "the", "tea", "ten", "tech", "tee", "tel"].map(String::from);
        assert_eq!(
            kept("teh", offered),
            ["the", "tea", "ten", "tech", "tee"].map(String::from)
        );
    }

    #[test]
    fn a_grammar_mistake_has_its_message_and_corrections() {
        let issues = issues_of(
            "I ate a apple.",
            vec![Checked::Grammar {
                start: 6,
                len: 7,
                message: "Use “an” before a vowel.".into(),
                corrections: vec!["an apple".into(), "a apple".into()],
            }],
        );
        assert_eq!(
            issues,
            vec![Issue {
                from: 6,
                to: 13,
                kind: "grammar",
                suggestions: Some(vec!["an apple".into()]),
                message: Some("Use “an” before a vowel.".into()),
            }]
        );
    }

    #[test]
    fn ranges_are_in_utf16_units_and_never_past_the_text() {
        // The emoji takes two units: "teh" starts at 3.
        let issues = issues_of(
            "\u{1f600} teh",
            vec![
                Checked::Misspelled { start: 3, len: 3 },
                Checked::Misspelled { start: 5, len: 3 },
                Checked::Misspelled { start: 2, len: 0 },
                Checked::Misspelled {
                    start: usize::MAX,
                    len: 2,
                },
            ],
        );
        assert_eq!(
            issues.iter().map(|i| (i.from, i.to)).collect::<Vec<_>>(),
            vec![(3, 6)]
        );
    }

    #[test]
    fn an_issue_is_sent_as_the_editor_reads_it() {
        let word = Issue {
            from: 1,
            to: 4,
            kind: "spelling",
            suggestions: None,
            message: None,
        };
        assert_eq!(
            serde_json::to_string(&word).unwrap(),
            r#"{"from":1,"to":4,"kind":"spelling"}"#
        );
        let grammar = Issue {
            from: 1,
            to: 4,
            kind: "grammar",
            suggestions: Some(vec!["an".into()]),
            message: Some("Use “an”.".into()),
        };
        assert_eq!(
            serde_json::to_string(&grammar).unwrap(),
            r#"{"from":1,"to":4,"kind":"grammar","suggestions":["an"],"message":"Use “an”."}"#
        );
    }

    #[test]
    fn a_check_stops_when_its_time_is_up_and_leaves_the_rest_for_the_next() {
        use std::cell::Cell;
        use std::time::{Duration, Instant};
        let start = Instant::now();
        // Each text takes 60 ms, by a clock the test keeps.
        let clock = Cell::new(start);
        let texts: Vec<String> = (0..10).map(|n| format!("text {n}")).collect();
        let checked = check_within(
            &texts,
            Duration::from_millis(150),
            || clock.get(),
            |_| {
                clock.set(clock.get() + Duration::from_millis(60));
                Vec::new()
            },
        );
        // 0, 60 and 120 ms are within the time; at 180 ms the check stops.
        assert_eq!(checked.len(), 3);
        // One text is always checked, however slow.
        let slow = check_within(&texts, Duration::ZERO, Instant::now, |_| Vec::new());
        assert_eq!(slow.len(), 1);
    }

    #[test]
    fn checks_and_guesses_run_off_the_main_thread() {
        // A plain `#[tauri::command]` runs on the main thread, where a slow check would hold every
        // window up; `async` runs it on a thread of Tauri's pool.
        let source = include_str!("spelling.rs");
        for name in ["spelling_check", "spelling_guesses"] {
            let at = source
                .find(&format!("pub fn {name}("))
                .expect("the command is there");
            let before = &source[..at];
            let attribute = before.rfind("#[tauri::command").expect("it is a command");
            assert!(
                source[attribute..at].starts_with("#[tauri::command(async)]"),
                "{name} is not async"
            );
        }
    }

    /// Asks the real checker, which answers by the Mac's settings and language: run by hand.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "asks the system's spell checker, whose answer depends on the Mac's settings"]
    fn the_system_checker_corrects_a_typo() {
        let typo = query("recieving", "I am ").unwrap();
        let started = std::time::Instant::now();
        assert_eq!(
            choose(&typo, macos::check(&typo, 0), |q| macos::suggest(q, 0)),
            Some("receiving".to_string())
        );
        eprintln!("first call: {:?}", started.elapsed());
        let started = std::time::Instant::now();
        assert!(choose(&typo, macos::check(&typo, 0), |q| macos::suggest(q, 0)).is_some());
        eprintln!("second call: {:?}", started.elapsed());
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn elsewhere_the_command_answers_nothing() {
        assert_eq!(correct_word_in("main", "recieving", "Hello "), None);
        assert_eq!(check_in("main", &["I recieve it".into()]), None);
        assert_eq!(guesses_in("main", "recieve", "I "), None);
    }

    /// Asks the real checker for guesses, which depend on the Mac's settings: run by hand.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "asks the system's spell checker, whose answer depends on the Mac's settings"]
    fn the_system_checker_flags_a_typo_and_a_grammar_mistake() {
        let texts = vec![
            "I am recieving it.".to_string(),
            "I am receiving it.".to_string(),
            "This is a test. I have a apple.".to_string(),
        ];
        let checked = check_in("test-window", &texts).unwrap();
        eprintln!("{checked:#?}");
        let typo = &checked[0][0];
        assert_eq!((typo.from, typo.to, typo.kind), (5, 14, "spelling"));
        // Its guesses are asked for apart.
        assert_eq!(typo.suggestions, None);
        let guessed = guesses_in("test-window", "recieving", "I am ").unwrap();
        assert!(guessed.contains(&"receiving".to_string()));
        assert!(checked[1].is_empty());
        // "a" in the second sentence, by its place in the text, not in the sentence.
        let grammar = &checked[2][0];
        assert_eq!(
            (grammar.from, grammar.to, grammar.kind),
            (23, 24, "grammar")
        );
        assert_eq!(grammar.suggestions, Some(vec!["an".to_string()]));
        assert!(grammar.message.is_some());
    }
    /// Times a check of 40 paragraphs full of names, and a guess, against the real checker: run by
    /// hand, with `--nocapture`, to see what a check costs (#1391's review).
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "asks the system's spell checker, and times it"]
    fn a_check_of_forty_paragraphs_full_of_names_is_quick() {
        let paragraph = "Kadauke met Wojciech, Siobhan and Nguyen in Ouagadougou to recieve the \
                         Grzegorz report, which Thiruvananthapuram and Llanfairpwllgwyngyll teh team wrote.";
        let texts: Vec<String> = (0..40).map(|n| format!("{paragraph} ({n})")).collect();
        let started = std::time::Instant::now();
        let checked = check_in("test-window", &texts).unwrap();
        let took = started.elapsed();
        let flagged: usize = checked.iter().map(Vec::len).sum();
        eprintln!(
            "check: {} of 40 paragraphs, {flagged} flags, {took:?}",
            checked.len()
        );
        assert!(took < std::time::Duration::from_millis(400));
        let started = std::time::Instant::now();
        let guessed = guesses_in("test-window", "recieve", "to ");
        eprintln!("one word's guesses: {:?}, {:?}", guessed, started.elapsed());
    }

    /// Asks the real checker for a text replacement and an autocorrection end to end, as a word a
    /// space ends asks (#1440): run by hand, as both follow this Mac's settings and replacements.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "asks the system's spell checker, whose answer depends on the Mac's settings"]
    fn the_system_gives_a_text_replacement_and_an_autocorrection() {
        use objc2_app_kit::NSSpellChecker;
        eprintln!(
            "autocorrect {}, replacements {}, period {}",
            NSSpellChecker::isAutomaticSpellingCorrectionEnabled(),
            NSSpellChecker::isAutomaticTextReplacementEnabled(),
            NSSpellChecker::isAutomaticPeriodSubstitutionEnabled(),
        );
        eprintln!("omw: {:?}", correct_word_in("test-window", "omw", "I am "));
        eprintln!(
            "recieving: {:?}",
            correct_word_in("test-window", "recieving", "I am ")
        );
    }

    #[test]
    fn run_registers_the_defaults_before_it_builds_the_app() {
        // `run` in lib.rs: the registration comes before the builder, whose `setup` opens the
        // first window, the install question or the main window. Tauri opens none of the windows
        // in tauri.conf.json itself; the app does, from `setup` on.
        let lib = include_str!("lib.rs");
        let (_, run) = lib.split_once("pub fn run() {").expect("lib.rs has `run`");
        let registers = run
            .find("spelling::register_defaults();")
            .expect("`run` doesn't register the defaults");
        let builds = run
            .find("tauri::Builder::default()")
            .expect("`run` doesn't build the app");
        assert!(
            registers < builds,
            "`run` registers the defaults after it builds the app"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_defaults_turn_the_switch_on_and_nothing_else() {
        use super::macos;
        use objc2_foundation::{NSNumber, NSString};

        let defaults = macos::defaults();
        assert_eq!(defaults.count(), 1);
        let switch = defaults
            .objectForKey(&NSString::from_str(macos::CHECK_SPELLING_WHILE_TYPING))
            .expect("the switch isn't in the defaults");
        // A number, which WebKit reads with `boolForKey:`, as YES.
        let switch = switch
            .downcast_ref::<NSNumber>()
            .expect("the switch isn't a number");
        assert!(switch.as_bool());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_switch_is_registered_where_nothing_is_saved() {
        use super::{macos, register_defaults};
        use objc2_foundation::{NSNumber, NSRegistrationDomain, NSString, NSUserDefaults};

        register_defaults();
        let standard = NSUserDefaults::standardUserDefaults();
        // The registration domain is never written to disk, and every other domain wins over it:
        // the app's own, where the context menu saves the person's choice, and the global one.
        // SAFETY: a constant of Foundation's, there before any code of the app's runs.
        let registered = standard.volatileDomainForName(unsafe { NSRegistrationDomain });
        let switch = registered
            .objectForKey(&NSString::from_str(macos::CHECK_SPELLING_WHILE_TYPING))
            .expect("the switch isn't registered");
        let switch = switch
            .downcast_ref::<NSNumber>()
            .expect("the switch isn't a number");
        assert!(switch.as_bool());
    }
}
