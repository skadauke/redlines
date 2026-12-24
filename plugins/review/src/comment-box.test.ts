// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { CommentBox } from './comment-box.ts';

const actions = () => ({
  post: () => ({ thread: 't', id: 't' }),
  edited: () => {},
  close: () => {},
  resize: () => {},
  reveal: () => {},
});

describe('the comment box’s width observer', () => {
  const made: unknown[] = [];
  const view = document.defaultView as unknown as { ResizeObserver?: unknown };
  const original = view.ResizeObserver;
  afterEach(() => {
    made.length = 0;
    view.ResizeObserver = original;
  });
  const stub = () => {
    class Observer {
      constructor() {
        made.push(this);
      }
      observe() {}
      disconnect() {}
    }
    view.ResizeObserver = Observer;
  };

  it('watches a field on the page, laid out or not yet (#2193)', () => {
    stub();
    const box = new CommentBox('Reply', {}, actions());
    document.body.append(box.dom);
    box.open(false);
    expect(made).toHaveLength(1);
    box.dom.remove();
  });

  it('makes none for a field that has left the page (#2193)', () => {
    stub();
    const box = new CommentBox('Reply', {}, actions());
    // Never on the page, as a box after Cancel or Post is once its note goes: a draft refits it.
    box.setDraft('A draft');
    expect(made).toHaveLength(0);
  });
});
