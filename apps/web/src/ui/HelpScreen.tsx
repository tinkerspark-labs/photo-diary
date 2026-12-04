import { useRef, useState } from 'react';
import { hrefOf } from './useRoute.js';

const ORDER_NOTES = `Bound document, A5, printed double-sided in colour.
Print at actual size (no scaling or "fit to page").
Tall pages: flip on the long edge. Wide pages: flip on the short edge.
Coil binding on the left edge of the first page (the left of the front cover).
Inside pages in one file. If there is a separate cover file, print it on card.
Please don't trim the pages.`;

/** "How to print at Officeworks" (a diary), in plain words. What Officeworks said at the proof is still to be added. */
export function HelpScreen({ topic }: { topic?: 'calendar' }) {
  if (topic === 'calendar') return <CalendarHelp />;
  return <DiaryHelp />;
}

function DiaryHelp() {
  const [copied, setCopied] = useState('');

  const notes = useRef<HTMLPreElement>(null);

  // Over plain LAN HTTP the browser has no clipboard API (G-16), so select the text and use the older copy command.
  function copy() {
    const el = notes.current;
    let ok = false;
    if (el) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }
    setCopied(
      ok
        ? 'Copied. Paste it into the order notes.'
        : 'The notes are selected. Press and hold them, then choose Copy.',
    );
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>How to print at Officeworks</h1>
        <a className="btn" href={hrefOf({ name: 'diaries' })}>
          My diaries
        </a>
      </div>
      <div className="stack" style={{ marginTop: '1rem' }}>
        <section className="panel">
          <h2>1. Make a proof first</h2>
          <p>
            On the Print screen, make a proof. It is a few pages, and it shows how the printer
            handles your photos, your writing lines and the binding. Print it, look at it, and only
            then order the whole diary.
          </p>
        </section>
        <section className="panel">
          <h2>2. Which file to order</h2>
          <ul>
            <li>
              <strong>Cover inside the diary:</strong> one file, the whole diary.
            </li>
            <li>
              <strong>Cover printed on its own:</strong> two files. The cover file is printed on
              card. The inside pages are printed on normal paper.
            </li>
          </ul>
          <p>
            The whole diary is bigger than the self-serve machines allow (50 MB), so order it online
            or at the counter.
          </p>
        </section>
        <section className="panel">
          <h2>3. Settings to ask for</h2>
          <ul>
            <li>Size A5, printed on both sides, in colour.</li>
            <li>
              <strong>Actual size.</strong> No scaling and no “fit to page”, or the pages shrink.
            </li>
            <li>
              <strong>Double-sided:</strong> a tall diary flips on the long edge. A wide diary flips
              on the short edge.
            </li>
            <li>
              <strong>Coil binding</strong> on the left edge of the first page, with the holes
              punched through the blank strip inside the pages.
            </li>
            <li>
              Paper: you write on these pages, so ask what paper weights they offer. A heavier paper
              is nicer to write on.
            </li>
          </ul>
        </section>
        <section className="panel">
          <h2>4. What to expect at the edge</h2>
          <p>
            The printer leaves about 5 mm blank all the way round, and Officeworks doesn’t trim the
            pages. Your photos run to the edge so the blank strip looks like a border. The Print
            check pages in the proof have rulers, so you can measure the strip on your own printout.
          </p>
        </section>
        <section className="panel">
          <h2>5. Order notes you can copy</h2>
          <p>Paste this into the notes box of the online order, or show it at the counter.</p>
          <pre
            ref={notes}
            tabIndex={0}
            aria-label="Order notes"
            style={{ whiteSpace: 'pre-wrap', userSelect: 'text', margin: '0 0 1rem' }}
          >
            {ORDER_NOTES}
          </pre>
          <button type="button" className="btn" onClick={copy}>
            Copy the order notes
          </button>
          {copied && (
            <p role="status" className="hint" style={{ marginTop: '0.5rem' }}>
              {copied}
            </p>
          )}
        </section>
        <p className="hint">
          Officeworks can change what it offers. If the staff say something different at your proof,
          follow them, and tell whoever looks after the diary so this page can be updated.
        </p>
      </div>
    </>
  );
}

const CALENDAR_ORDER_NOTES = `Print the attached file double-sided in colour, on A4 paper (A3 if the file is A3).
Flip on the short edge. Print at actual size (no scaling or "fit to page").
Then fold the stack in half across the middle and staple it in the fold, two staples.
Please don't trim the pages.`;

/**
 * How to print a wall calendar (DD-33), in plain words. It is a small booklet whose spine runs across the middle:
 * what the shop does is print the sheets, fold them in half and staple. What Officeworks offers for A3 and for
 * folding is not confirmed yet, so this page says what to ask and not what they will say.
 */
function CalendarHelp() {
  const [copied, setCopied] = useState('');
  const notes = useRef<HTMLPreElement>(null);
  // Over plain LAN HTTP the browser has no clipboard API (G-16), so select the text and use the older copy command.
  function copy() {
    const el = notes.current;
    let ok = false;
    if (el) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }
    setCopied(
      ok
        ? 'Copied. Paste it into the order notes.'
        : 'The notes are selected. Press and hold them, then choose Copy.',
    );
  }
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0 }}>How to print a wall calendar</h1>
        <a className="btn" href={hrefOf({ name: 'diaries' })}>
          My diaries
        </a>
      </div>
      <div className="stack" style={{ marginTop: '1rem' }}>
        <p className="notice notice--info">
          The print settings for a wall calendar haven’t been checked with Officeworks yet. Print
          one test sheet first, and ask the staff the questions below.
        </p>
        <section className="panel">
          <h2>1. What you are making</h2>
          <p>
            A small booklet: sheets folded in half and stapled in the middle. Each month is two
            pages. The photo is above the staples and the days are below them. To turn the month,
            lift the bottom page up and over. Its back is next month’s photo, and the page under it
            is next month’s days.
          </p>
        </section>
        <section className="panel">
          <h2>2. Print one test sheet first</h2>
          <ol>
            <li>
              On the Print screen, choose <strong>The sheets to print</strong> and make the file.
            </li>
            <li>
              Print the first two pages of it on your own printer, double-sided, flipping on the
              short edge. That is one sheet.
            </li>
            <li>Fold it in half across the middle and staple it in the fold.</li>
            <li>
              Open it like a book turned on its side. Check that the photo is above the staples, the
              days are below them, and that both pages are the right way up.
            </li>
          </ol>
          <p>
            If a page is upside down, or the back doesn’t match the front, tell whoever looks after
            the diary which edge you flipped on and what you saw, and the file can be changed.
          </p>
        </section>
        <section className="panel">
          <h2>3. Which file to order</h2>
          <ul>
            <li>
              <strong>The sheets to print:</strong> the pages are already placed on each sheet in
              the right order. Ask for it printed double-sided, then folded and stapled.
            </li>
            <li>
              <strong>The pages in order:</strong> to look at on screen. Only use it if the shop has
              a booklet setting that puts the pages in order for you, and ask them how it turns the
              pages.
            </li>
          </ul>
        </section>
        <section className="panel">
          <h2>4. Questions to ask the shop</h2>
          <ul>
            <li>Do you print on A3 as well as A4, double-sided and in colour?</li>
            <li>Can you fold the sheets in half and staple them in the middle?</li>
            <li>How much blank edge does the printer leave round each page?</li>
            <li>Will you print at actual size, with no scaling?</li>
            <li>What is the biggest file you take online?</li>
          </ul>
          <p>
            A4 sheets give pages the size of A5, which is the easiest to get printed. Ask about A3
            if you want bigger boxes for each day.
          </p>
        </section>
        <section className="panel">
          <h2>5. Order notes you can copy</h2>
          <p>Paste this into the notes box of the online order, or show it at the counter.</p>
          <pre
            ref={notes}
            tabIndex={0}
            aria-label="Order notes"
            style={{ whiteSpace: 'pre-wrap', userSelect: 'text', margin: '0 0 1rem' }}
          >
            {CALENDAR_ORDER_NOTES}
          </pre>
          <button type="button" className="btn" onClick={copy}>
            Copy the order notes
          </button>
          {copied && (
            <p role="status" className="hint" style={{ marginTop: '0.5rem' }}>
              {copied}
            </p>
          )}
        </section>
        <p className="hint">
          Officeworks can change what it offers. If the staff say something different, follow them,
          and tell whoever looks after the diary so this page can be updated.
        </p>
      </div>
    </>
  );
}
