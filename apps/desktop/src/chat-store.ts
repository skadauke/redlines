// Where a document's chat is kept (#1194): the app's own data folder (src-tauri/src/chats.rs), never
// the Markdown file. A plain browser tab has no folder and keeps chats in memory, as its saves are.

import type { ChatStore, MovedChat } from '@redlines/agents';
import { memoryStore } from '@redlines/agents';
import { invoke } from '@tauri-apps/api/core';

/** The app's store, which the window reaches by six commands. */
export function tauriChatStore(): ChatStore {
  return {
    read: (key) => invoke<string | null>('chat_read', { key }),
    write: (key, text) => invoke('chat_write', { key, text }),
    remove: (key) => invoke('chat_delete', { key }),
    move: (from, to) => invoke('chat_move', { from, to }),
    // A chat is found by its file's identity too, and the identity is renewed when it is looked at.
    touch: (key) => invoke('chat_touch', { key }),
    moved: () => invoke<MovedChat[]>('chat_moved'),
  };
}

/** The plain page's store, in memory; its `gone` says which chats' documents can't be found. */
export function browserChatStore(): ReturnType<typeof memoryStore> {
  return memoryStore();
}
