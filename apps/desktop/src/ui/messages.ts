// Messages: what the app says to the person, and where it says it (#1556). Each message is one of
// four kinds, and its kind decides its place:
//
//   refusal  something you tried didn't happen          the top center
//   warning  something went wrong, or may be lost       the top center
//   ask      a question that waits for the buttons      the lower right
//   news     worth knowing, and asks nothing now         the lower right
//
// The top center is where the eyes are (under the title bar, over the page): a refusal or a
// warning is about what the person is doing, so it shows there. A warning stays until it has been
// read; a refusal passes by, or stays when the document keeps saying it. The lower right is out of
// the way: news and questions must not interrupt. None of them takes the focus.
//
// Every message the app shows is in the table of docs/design.md §5.15 with its kind, and
// `messages.node.test.ts` holds the table and the sources to each other and to these places.

/** What a message is. */
export type MessageKind = 'refusal' | 'warning' | 'ask' | 'news';

/** A message: its words, and what kind of message it is. */
export interface Message {
  kind: MessageKind;
  text: string;
}

/** The two places a message shows: under the title bar, and in the lower-right corner. */
export type MessagePlace = 'top' | 'corner';

/** The place of each kind. */
export const MESSAGE_PLACES: Readonly<Record<MessageKind, MessagePlace>> = {
  refusal: 'top',
  warning: 'top',
  ask: 'corner',
  news: 'corner',
};

/** The kinds that show at the top center. */
export const isTopKind = (kind: MessageKind): boolean => MESSAGE_PLACES[kind] === 'top';
