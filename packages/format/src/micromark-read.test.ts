import { describe, expect, it } from 'vitest';
import { readHtml, readHtmlLines } from './micromark-read.ts';

describe('readHtmlLines', () => {
  it("keeps a paragraph's line breaks, which readHtml folds into spaces", () => {
    expect(readHtml('Bo said\nZed last')).toBe(readHtml('Bo said Zed last'));
    expect(readHtmlLines('Bo said\nZed last')).not.toBe(readHtmlLines('Bo said Zed last'));
  });
  it('drops what shows nowhere: comments, white space at a line end, blank lines, CRLF', () => {
    expect(readHtmlLines('a <!--x--> \r\nb\r\n\r\n\r\nc')).toBe(readHtmlLines('a\nb\n\nc'));
  });
  it("drops the line break after an item's opener", () => {
    expect(readHtmlLines('- <!--ins x-->\n  a')).toBe(readHtmlLines('- a'));
  });
});
