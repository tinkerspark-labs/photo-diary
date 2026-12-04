import { describe, expect, it } from 'vitest';
import { bytesWords, downloadUrl, galleryUrl } from './galleryApi.js';
import { parseRoute, routeHash } from './router.js';

describe('gallery addresses', () => {
  it('asks the server only for what was chosen, and trims the search', () => {
    expect(galleryUrl({})).toBe('/api/gallery');
    expect(
      galleryUrl({ scope: 'shared', q: '  zoo ', sort: 'taken', unused: true, offset: 60 }),
    ).toBe('/api/gallery?scope=shared&q=zoo&sort=taken&unused=1&offset=60');
    expect(galleryUrl({ q: '   ' })).toBe('/api/gallery');
    expect(galleryUrl({ album: 'a_1', bin: true })).toBe('/api/gallery?album=a_1&bin=1');
    expect(downloadUrl(['i_a', 'i_b'])).toBe('/api/gallery/download?ids=i_a,i_b');
  });
  it('reads and writes the gallery and album screens', () => {
    expect(parseRoute('#/gallery')).toEqual({ name: 'gallery' });
    expect(parseRoute('#/gallery/album/a_12ab')).toEqual({ name: 'gallery', album: 'a_12ab' });
    expect(parseRoute('#/gallery/album/bad id!')).toEqual({ name: 'gallery' });
    expect(routeHash({ name: 'gallery' })).toBe('#/gallery');
    expect(routeHash({ name: 'gallery', album: 'a_12ab' })).toBe('#/gallery/album/a_12ab');
  });
  it('says sizes in plain words', () => {
    expect(bytesWords(200)).toBe('1 KB');
    expect(bytesWords(5 * 1024 ** 2)).toBe('5 MB');
    expect(bytesWords(2.5 * 1024 ** 3)).toBe('2.5 GB');
  });
});
