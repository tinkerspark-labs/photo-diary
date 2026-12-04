import { drawStats, summarise } from '../api/stats.js';
import { useVanilla } from './useStore.js';

/** A plain readout of how long the page preview takes to draw, for sending back from the phone. */
export function DebugScreen() {
  const samples = useVanilla(drawStats, (s) => s.samples);
  const f = summarise(samples.map((x) => x.frame));
  const j = summarise(samples.map((x) => x.js));
  const text = `Preview redraw to screen (ms): last ${f.last.toFixed(0)}, median ${f.median.toFixed(0)}, 95th ${f.p95.toFixed(0)}, slowest ${f.max.toFixed(0)}, from ${f.count} draws. Drawing alone: median ${j.median.toFixed(0)}, slowest ${j.max.toFixed(0)}. ${navigator.userAgent}`;
  return (
    <>
      <h1>How fast the pages draw</h1>
      <p>Open a week, change something a few times, then come back here and send the line below.</p>
      <p className="panel" style={{ wordBreak: 'break-word' }}>
        {text}
      </p>
    </>
  );
}
