import { useState } from 'react';
import { TOUR_STEPS, markTourSeen, tourSeen } from '../api/tour.js';

/** A short, skippable walk through the diary, shown once on My diaries and available again from a button. */
export function Tour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  if (!open) return null;
  const last = step === TOUR_STEPS.length - 1;
  const s = TOUR_STEPS[step]!;
  const finish = () => {
    markTourSeen();
    setStep(0);
    onClose();
  };
  return (
    <section className="callout" aria-labelledby="tour-title">
      <p className="hint mt-0">
        Step {step + 1} of {TOUR_STEPS.length}
      </p>
      <h2 id="tour-title" className="mt-0">
        {s.title}
      </h2>
      <p aria-live="polite">{s.text}</p>
      <div className="row">
        {step > 0 && (
          <button type="button" className="btn" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {last ? (
          <button type="button" className="btn btn--primary" onClick={finish}>
            Finish
          </button>
        ) : (
          <button type="button" className="btn btn--primary" onClick={() => setStep(step + 1)}>
            Next
          </button>
        )}
        {!last && (
          <button type="button" className="btn btn--quiet" onClick={finish}>
            Skip the tour
          </button>
        )}
      </div>
    </section>
  );
}

export const shouldShowTour = (): boolean => !tourSeen();
