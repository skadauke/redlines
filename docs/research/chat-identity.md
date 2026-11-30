# How a chat finds its document again

Status: a spike for #1592, November 2026.

A chat is private, kept in the app's data on this Mac and never in the Markdown file (design §8.7).
Today it is found by the document's path, so a rename or a move in Finder loses it. The decision on
#1592 is to find it by the file's identity on disk, then the path, and to list the chats whose
document can't be found, so that one can be attached. This note says what a file keeps of its
identity when things happen to it, and what the rule is.

## The test

[`apps/desktop/scripts/file-identity-check.ts`](../../apps/desktop/scripts/file-identity-check.ts)
makes a document in a fresh folder, does one thing to it, and compares the file at the path it should
be at with the one it was: the device and inode (what a macOS bookmark and the file resource
identifier stand on, on APFS), and the birth time. Run on an APFS volume of this Mac (`node apps/desktop/scripts/file-identity-check.ts`, Node 24 or later):

| What happens to the document                                              | Same file at its place | Inode and birth time kept | Old path still holds a file |
| ------------------------------------------------------------------------- | ---------------------- | ------------------------- | --------------------------- |
| Renamed in Finder (same folder)                                           | yes                    | yes                       | no                          |
| Moved to another folder, same volume                                      | yes                    | yes                       | no                          |
| `git mv`                                                                  | yes                    | yes                       | no                          |
| Saved in place (Redlines' own Save, an editor that writes the open file)  | yes                    | yes                       | the same                    |
| Duplicated (Finder copy)                                                  | **no**                 | no                        | the original                |
| Saved atomically (temp file, rename over: the command line, most editors) | **no**                 | no                        | another file                |
| Deleted and written again (a sync client, a script)                       | **no**                 | no                        | another file                |
| `git checkout -- plan.md` after an edit                                   | **no**                 | no                        | another file                |
| Renamed, then saved atomically, before anyone looked                      | **no**                 | no                        | nothing                     |

## What it says

- **A rename or a move keeps the file, and an atomic save does not.** Redlines' own Save writes the
  file in place and keeps its inode, but its command line (and every agent that edits through it),
  git, sync clients and most editors save atomically, so the inode of a document changes all the
  time. A chat keyed by identity alone would be lost the first time one of them saves it.
- **So the path stays the first key, and the identity is the second.** What finds a document after
  Finder renamed it is the identity the app saw the last time it looked at the file, and every save
  by the app or by an agent (which the watcher sees) is such a look. A rename in Finder is then the
  one case where the path is gone and the file is the same.
- **The path rule wins.** If something else is saved at a renamed document's old path (a new file
  made there, a sync client putting back what was moved), that file gets the chat kept under that
  path: the path is the first key, and the identity is looked at only when the path holds no chat.
  The chat is the old path's whichever file stands there; the person can delete it from its row.
- **A copy is a new document.** It has no chat, which is right: a chat is about the copy's own text from
  now on.
- **Two things between two looks lose it.** A document renamed while Redlines is closed, and then saved
  atomically by something else, matches neither the path nor the identity. Its chats go to the list of
  chats for documents that moved (design §8.7), where one click attaches them to the open document.
  It is never attached by a guess.

## The rule

1. A chat file keeps, beside the path it is kept under, the identity of the file it is about: the inode and
   the birth time, to the nanosecond: a system that gives a freed inode to the next file (Linux) is
   told apart by the birth time, though a file made in the same tick of a coarse clock can share both.
   Not the size, which an editor that saves in place changes while the inode stays. Not the device number, which macOS gives a volume when it mounts it, and which is not
   the same after a restart. Not in the document: a plain Markdown file stays byte for byte as it was
   written (format §5.6, §9.2).
2. When a document is opened: the chat of its path; else the chat whose identity is this file's, when
   its path no longer holds that file; else none. A match by identity is moved to the new path.
3. The identity is written again whenever the chat is, and whenever the document is opened, saved by the
   app, or seen to change on disk.
4. A chat whose path holds no file and whose identity matches no open document is listed as moved.

## Not tried here

- **Dropbox and iCloud Drive.** Trying them would change someone's synced folder. Both are File Provider
  folders on a current Mac: a rename or a move on this Mac is a rename or a move, and an update from
  another device arrives as a replacement (a new inode at the same path), which the rule treats as a
  save: the path finds the chat. A file that was evicted and downloaded again may be a new file at the
  same path. A mismatch is read as "no match", never as an error and never as another document's chat.
- **A macOS bookmark.** It resolves by the same file id, and then by path, so it would lose an atomic save
  as well; what it adds (a file on a volume that was unmounted and mounted again) needs Objective-C
  bindings the app doesn't have. Not used.
- **Windows.** The file index there is not kept the same way; the path alone finds a chat, and the list of
  moved chats does the rest.
