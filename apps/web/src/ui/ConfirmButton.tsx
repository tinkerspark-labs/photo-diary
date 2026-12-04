import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A button that does nothing on the first tap: it asks "Tap again to …" and only acts on a second tap within a few
 * seconds. Used where one slip would log someone out or change their password.
 */
export function ConfirmButton({
  children,
  confirm,
  onConfirm,
  className,
  disabled,
}: {
  children: ReactNode;
  /** What the button says while it waits, for example "Tap again to turn off". */
  confirm: string;
  onConfirm: () => void;
  className?: string;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={className}
      disabled={disabled}
      aria-live="polite"
      onClick={() => {
        if (!asking) {
          setAsking(true);
          timer.current = setTimeout(() => setAsking(false), 5000);
          return;
        }
        clearTimeout(timer.current);
        setAsking(false);
        onConfirm();
      }}
      onBlur={() => {
        clearTimeout(timer.current);
        setAsking(false);
      }}
    >
      {asking ? confirm : children}
    </button>
  );
}
