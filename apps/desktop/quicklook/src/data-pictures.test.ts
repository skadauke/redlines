import { describe, expect, it } from 'vitest';
import { dataPictureOf } from './data-pictures.ts';

describe('dataPictureOf', () => {
  it('is the address of a picture embedded as base64, as the document wrote it', () => {
    for (const src of [
      'data:image/png;base64,iVBORw0KGgo=',
      'data:image/svg+xml;charset=utf-8;base64,PHN2Zz48L3N2Zz4=',
      'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ+/AAA==',
      'DATA:IMAGE/PNG;BASE64,AAAA',
    ]) {
      expect(dataPictureOf(src), src).toBe(src);
    }
  });

  it('is nothing for an address that is not an image in base64', () => {
    for (const src of [
      'data:text/html;base64,PGI+eDwvYj4=',
      'data:application/pdf;base64,AAAA',
      'data:image/svg+xml,%3Csvg%2F%3E',
      'data:image/png,AAAA',
      'data:;base64,AAAA',
      'data:image/png;base64,',
      'data:image/png;base64,AA AA',
      'data:image/png;base64,AA%2BA',
      'data:image/png;base64,AA-A',
      'data:image/png;base64,AAAA=A',
      'https://example.com/a.png',
      'images/a.png',
      'javascript:alert(1)',
      '',
    ]) {
      expect(dataPictureOf(src), src).toBeNull();
    }
  });
});
