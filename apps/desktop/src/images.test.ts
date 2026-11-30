import { describe, expect, it } from 'vitest';
import {
  localImagePath,
  localPicturePath,
  localPictureUrl,
  pictureFolderOf,
  relativeImagePath,
} from './images.ts';

const url = (path: string) => `asset://${path}`;
const at = (src: string, document = '/repo/docs/plan.md', project = '/repo') =>
  localPictureUrl(src, document, [project], url);

describe('localPictureUrl', () => {
  it('resolves a path relative to the document', () => {
    expect(at('cat.png')).toBe('asset:///repo/docs/cat.png');
    expect(at('./img/cat.png')).toBe('asset:///repo/docs/img/cat.png');
    expect(at('../logo.png')).toBe('asset:///repo/logo.png');
  });

  it('resolves an absolute path inside the project', () => {
    expect(at('/repo/shots/a.png')).toBe('asset:///repo/shots/a.png');
  });

  it('leaves out a file outside the project', () => {
    expect(at('../../secret.png')).toBeNull();
    expect(at('/etc/hosts')).toBeNull();
    expect(at('../../../../../x.png')).toBeNull();
    // A folder that only starts with the project's name.
    expect(at('/repository/a.png')).toBeNull();
    expect(at('../a.png', '/repo/docs/plan.md', '/repo/docs')).toBeNull();
  });

  it('does not let a .. climb out and back in', () => {
    expect(at('../../repo/docs/../a.png')).toBe('asset:///repo/a.png');
    expect(at('a/../../../x.png')).toBeNull();
  });

  it('takes the whole folder of a document with no folder, as a browser tab’s is', () => {
    // A tab keeps one folder in memory, whose path is empty: every path in it is inside.
    const inTab = (src: string, document = 'sample.md') =>
      localPictureUrl(src, document, [''], url);
    expect(inTab('images/a.png')).toBe('asset://images/a.png');
    expect(inTab('a b.png')).toBe('asset://a b.png');
    expect(inTab('./images/a.png')).toBe('asset://images/a.png');
    // Nothing above it, and no path that names a place by its own.
    expect(inTab('../a.png')).toBeNull();
    expect(inTab('/etc/hosts')).toBeNull();
    expect(inTab('C:\\a.png')).toBeNull();
  });

  it('reads Windows paths', () => {
    expect(localPictureUrl('img\\a.png', 'C:\\work\\doc.md', ['C:\\work'], (p) => p)).toBe(
      'C:\\work\\img\\a.png',
    );
  });
});

describe('the folders the pictures of a document come from (#1557)', () => {
  // A document in a plain folder of the home folder: its own folder is the project, and the home
  // folder is the reach, wherever the picture is in it.
  const folders = ['/Users/ada/notes', '/Users/ada'];
  const doc = '/Users/ada/notes/plan.md';

  it('takes a picture from the project, and one from outside it in the home folder', () => {
    expect(localPicturePath('map.png', doc, folders)).toBe('/Users/ada/notes/map.png');
    expect(localPicturePath('../shared/map.png', doc, folders)).toBe('/Users/ada/shared/map.png');
    expect(localPicturePath('/Users/ada/Documents/a.png', doc, folders)).toBe(
      '/Users/ada/Documents/a.png',
    );
    expect(localPictureUrl('../shared/map.png', doc, folders, url)).toBe(
      'asset:///Users/ada/shared/map.png',
    );
  });

  it('leaves out a picture beyond both, and takes none where there is no folder', () => {
    expect(localPicturePath('../../bob/a.png', doc, folders)).toBeNull();
    expect(localPicturePath('/etc/a.png', doc, folders)).toBeNull();
    // A folder that only starts with the home folder's name.
    expect(localPicturePath('/Users/adam/a.png', doc, folders)).toBeNull();
    expect(localPicturePath('map.png', doc, [])).toBeNull();
  });

  it('takes a document on another drive as far as that drive', () => {
    expect(
      localPicturePath('../../figures/a.png', '/Volumes/USB/work/notes/plan.md', [
        '/Volumes/USB/work/notes',
        '/Volumes/USB',
      ]),
    ).toBe('/Volumes/USB/figures/a.png');
  });

  it('names the folder that holds a picture, for Open in Preview', () => {
    expect(pictureFolderOf('/Users/ada/notes/map.png', folders)).toBe('/Users/ada/notes');
    expect(pictureFolderOf('/Users/ada/shared/map.png', folders)).toBe('/Users/ada');
    expect(pictureFolderOf('/Users/bob/map.png', folders)).toBeNull();
    expect(pictureFolderOf('C:\\work\\img\\a.png', ['C:\\work'])).toBe('C:\\work');
    // A browser tab's one folder, whose path is empty, holds every path.
    expect(pictureFolderOf('images/a.png', [''])).toBe('');
  });
});

describe('relativeImagePath', () => {
  it('writes the image as the document reaches it, beside, below or above', () => {
    expect(relativeImagePath('/p/doc.md', '/p/shot.png')).toBe('shot.png');
    expect(relativeImagePath('/p/doc.md', '/p/img/shot.png')).toBe('img/shot.png');
    expect(relativeImagePath('/p/notes/doc.md', '/p/img/a b.png')).toBe('../img/a b.png');
    expect(relativeImagePath('/p/a/b/doc.md', '/p/shot.png')).toBe('../../shot.png');
    expect(relativeImagePath('C:\\p\\doc.md', 'C:\\p\\img\\x.png')).toBe('img/x.png');
  });

  it('has none for a document with no file, or on another drive', () => {
    expect(relativeImagePath(null, '/p/shot.png')).toBeNull();
    expect(relativeImagePath('C:\\p\\doc.md', 'D:\\p\\x.png')).toBeNull();
  });
});

describe('the file an include names (#1175)', () => {
  // The build-21 Test Drive's layout: a document in a folder of Downloads that is no repository, so
  // that its project is its own folder, which has a space in a name above it.
  const folder = '/Users/ada/Downloads/Redlines Test Drive/build-21';
  const document = `${folder}/Build 21.qmd`;
  const included = (path: string) => localImagePath(path, document, folder);

  it('is a file beside the document, or below it', () => {
    expect(included('_method.qmd')).toBe(`${folder}/_method.qmd`);
    expect(included('./_method.qmd')).toBe(`${folder}/_method.qmd`);
    expect(included('parts/_method.qmd')).toBe(`${folder}/parts/_method.qmd`);
    expect(included('parts/../_method.qmd')).toBe(`${folder}/_method.qmd`);
  });

  it('is never a file outside the document’s folder', () => {
    expect(included('../_method.qmd')).toBeNull();
    expect(included('/Users/ada/Downloads/other.qmd')).toBeNull();
    expect(included('/etc/hosts')).toBeNull();
    expect(included(`../build-21-extra/_method.qmd`)).toBeNull();
  });
});
