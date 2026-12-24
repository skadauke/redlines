import { describe, expect, it } from 'vitest';
import { readHtml, readHtmlLines } from './micromark-read.ts';

describe('readHtmlLines', () => {
  it("keeps a paragraph's line breaks, which readHtml folds into spaces", () => {
    expect(readHtml('2.\nZed last')).toBe(readHtml('2. Zed last'));
    expect(readHtmlLines('2.\nZed last')).not.toBe(readHtmlLines('2. Zed last'));
  });
  it('drops what shows nowhere: comments, white space at a line end, blank lines, CRLF', () => {
    expect(readHtmlLines('a <!--x-->  \r\nb\r\n\r\n\r\nc')).toBe(readHtmlLines('a\nb\n\nc'));
  });
  it("drops the line break after an item's opener", () => {
    expect(readHtmlLines('- <!--ins x-->\n  a')).toBe(readHtmlLines('- a'));
  });
});
