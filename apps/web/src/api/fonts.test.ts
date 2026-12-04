import { describe, expect, it } from 'vitest';
import { CLASSIC } from '@photo-diary/renderer';
import { fontFor, fontWarning, roleWeight, suggestedCategory, withOverride } from './fonts.js';

describe('font choices', () => {
  it('picks a weight to suit where the font is used', () => {
    expect(roleWeight('heading')).toBe(700);
    expect(roleWeight('label')).toBe(700);
    expect(roleWeight('body')).toBe(400);
    expect(roleWeight('entry')).toBe(400);
  });

  it('shows the look’s font until one is chosen, and goes back to it when the choice is cleared', () => {
    const picked = withOverride(undefined, 'entry', { family: 'Caveat', weight: 400 });
    expect(fontFor(CLASSIC, picked, 'entry').family).toBe('Caveat');
    expect(fontFor(CLASSIC, picked, 'body').family).toBe(CLASSIC.fonts.body.family);
    expect(withOverride(picked, 'entry', undefined)).toBeUndefined();
  });

  it('keeps the other choices when one is cleared', () => {
    const a = withOverride(undefined, 'entry', { family: 'Caveat', weight: 400 });
    const b = withOverride(a, 'heading', { family: 'Lora', weight: 700 });
    expect(Object.keys(withOverride(b, 'entry', undefined)!)).toEqual(['heading']);
  });

  it('warns about decorative and handwriting fonts where small print would suffer, in plain words', () => {
    expect(fontWarning('body', 'display')).toMatch(/hard to read/);
    expect(fontWarning('entry', 'display')).toBeDefined();
    expect(fontWarning('heading', 'display')).toBeUndefined();
    expect(fontWarning('body', 'handwriting')).toMatch(/what you type/);
    expect(fontWarning('entry', 'handwriting')).toBeUndefined();
    expect(fontWarning('body', 'sans-serif')).toBeUndefined();
  });

  it('suggests handwriting for what she writes', () => {
    expect(suggestedCategory('entry')).toBe('handwriting');
    expect(suggestedCategory('heading')).toBe('all');
  });
});
