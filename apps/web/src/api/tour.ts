/** Whether this browser has been shown around. Kept on this device only, as a convenience (the diary itself is on the server). */
const KEY = 'pd-tour-seen';

export function tourSeen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function markTourSeen(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // A private window can refuse storage; the tour then shows again next time, which is harmless.
  }
}

export const TOUR_STEPS: { title: string; text: string }[] = [
  {
    title: 'Welcome to your photo diary',
    text: 'Each week has a photo on the left page and a planner on the right page. This takes under a minute.',
  },
  {
    title: 'Add a photo to each week',
    text: 'Open a diary, then a week, and choose a photo. Drag the circle to choose which part shows. Tall photos fit the page best.',
  },
  {
    title: 'Write in the planner',
    text: 'Type on any day in a week. What you type prints in the planner. Birthdays and holidays appear by themselves once you add them under Dates.',
  },
  {
    title: 'Make it yours',
    text: 'Look and layout changes the colours, fonts and style of every page. You can add stickers to any day. Nothing you do is lost: History brings back an earlier version.',
  },
  {
    title: 'Print it',
    text: 'On the Print screen, make a proof first. Print it, check it, then make the whole diary. “How to print at Officeworks” has the steps.',
  },
];
