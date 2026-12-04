import { describe, expect, it } from 'vitest';
import { sameWarnings } from './warnings.js';

describe('comparing warnings', () => {
  it('treats two lists with the same words as the same, so a redraw does not cause another redraw', () => {
    const a = [{ kind: 'text-truncated' as const, message: 'Mon: too long' }];
    expect(sameWarnings(a, [{ ...a[0]! }])).toBe(true);
    expect(sameWarnings(a, [])).toBe(false);
    expect(sameWarnings(a, [{ kind: 'text-truncated', message: 'Tue: too long' }])).toBe(false);
  });
});
