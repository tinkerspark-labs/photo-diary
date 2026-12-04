import { describe, expect, it } from 'vitest';
import {
  assembleDiaryDoc,
  chosenCalendars,
  blankCalendar,
  type DiaryRowForDoc,
} from '../src/index.js';

const diary: DiaryRowForDoc = {
  id: 'd_1',
  title: 'Test',
  year: 2027,
  startMonth: 1,
  orientation: 'portrait',
  coverMode: 'combined',
  notesPages: 4,
  themeId: 'classic',
};
const cal = (id: string, year = 2027) => blankCalendar(year, { id, name: id, colour: '#336699' });

describe('which school calendars a diary shows', () => {
  const all = ['a', 'b', 'c', 'd', 'e'].map((id) => cal(id));
  it('shows the first three of the year when none were chosen (diaries made before the choice existed)', () => {
    expect(chosenCalendars(all, undefined).map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });
  it('shows exactly the ones chosen, in the order chosen, up to three', () => {
    expect(chosenCalendars(all, ['d', 'a']).map((c) => c.id)).toEqual(['d', 'a']);
    expect(chosenCalendars(all, ['e', 'd', 'c', 'b']).map((c) => c.id)).toEqual(['e', 'd', 'c']);
  });
  it('shows none when she chose none, and ignores a calendar that has been deleted', () => {
    expect(chosenCalendars(all, [])).toEqual([]);
    expect(chosenCalendars(all, ['gone', 'b']).map((c) => c.id)).toEqual(['b']);
  });
  it('is applied when a diary is put together from its documents', () => {
    const docs = new Map<string, unknown>([
      ['schoolCalendars:2027', { calendars: [cal('a'), cal('b')] }],
      ['diary:d_1:settings', { title: 'T', schoolCalendarIds: ['b'] }],
    ]);
    expect(assembleDiaryDoc(diary, docs).schoolCalendars.map((c) => c.id)).toEqual(['b']);
  });
  it("includes next year's calendars for a diary that starts mid-year", () => {
    const docs = new Map<string, unknown>([
      ['schoolCalendars:2027', { calendars: [cal('a')] }],
      ['schoolCalendars:2028', { calendars: [cal('b', 2028)] }],
    ]);
    const july = assembleDiaryDoc({ ...diary, startMonth: 7 }, docs);
    expect(july.schoolCalendars.map((c) => c.id)).toEqual(['a', 'b']);
  });
});
