import { compose } from './stack.js';

/** Set E2E_KEEP=1 to leave the stack running (for example while looking at it in a browser). */
export default function teardown(): void {
  if (!process.env.E2E_KEEP) compose('down'); // never `down -v` without asking (G-25)
}
