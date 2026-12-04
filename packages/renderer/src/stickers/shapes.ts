/**
 * Small helpers that write SVG path data on the stickers' 100 x 100 grid, so each sticker is a few readable
 * lines rather than a long string of numbers.
 */
const f = (n: number) => Math.round(n * 100) / 100;

export function circle(cx: number, cy: number, r: number): string {
  return ellipse(cx, cy, r, r);
}

export function ellipse(cx: number, cy: number, rx: number, ry: number): string {
  return `M${f(cx - rx)} ${f(cy)}a${f(rx)} ${f(ry)} 0 1 0 ${f(2 * rx)} 0a${f(rx)} ${f(ry)} 0 1 0 ${f(-2 * rx)} 0Z`;
}

export function rect(x: number, y: number, w: number, h: number, r = 0): string {
  if (r <= 0) return `M${f(x)} ${f(y)}h${f(w)}v${f(h)}h${f(-w)}Z`;
  const k = Math.min(r, w / 2, h / 2);
  return (
    `M${f(x + k)} ${f(y)}h${f(w - 2 * k)}a${f(k)} ${f(k)} 0 0 1 ${f(k)} ${f(k)}v${f(h - 2 * k)}` +
    `a${f(k)} ${f(k)} 0 0 1 ${f(-k)} ${f(k)}h${f(-(w - 2 * k))}a${f(k)} ${f(k)} 0 0 1 ${f(-k)} ${f(-k)}` +
    `v${f(-(h - 2 * k))}a${f(k)} ${f(k)} 0 0 1 ${f(k)} ${f(-k)}Z`
  );
}

export function poly(...pts: number[]): string {
  let d = '';
  for (let i = 0; i < pts.length; i += 2)
    d += `${i === 0 ? 'M' : 'L'}${f(pts[i]!)} ${f(pts[i + 1]!)}`;
  return `${d}Z`;
}

/** An open line through points (for strokes). */
export function line(...pts: number[]): string {
  let d = '';
  for (let i = 0; i < pts.length; i += 2)
    d += `${i === 0 ? 'M' : 'L'}${f(pts[i]!)} ${f(pts[i + 1]!)}`;
  return d;
}

/** A star with `n` points, the first pointing up. */
export function star(cx: number, cy: number, outer: number, inner: number, n = 5): string {
  const pts: number[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 === 0 ? outer : inner;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return poly(...pts);
}

/** A regular polygon with the first corner pointing up. */
export function regular(cx: number, cy: number, r: number, n: number): string {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return poly(...pts);
}

/** `n` short lines pointing out from a centre, between two distances (rays, bursts, snowflake arms). */
export function rays(
  cx: number,
  cy: number,
  from: number,
  to: number,
  n: number,
  startDeg = -90,
): string {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = ((startDeg + (i * 360) / n) * Math.PI) / 180;
    d += `M${f(cx + from * Math.cos(a))} ${f(cy + from * Math.sin(a))}L${f(cx + to * Math.cos(a))} ${f(cy + to * Math.sin(a))}`;
  }
  return d;
}

/** A ring of `n` circles around a centre (flower petals). */
export function petals(cx: number, cy: number, ring: number, r: number, n: number): string {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    d += circle(cx + ring * Math.cos(a), cy + ring * Math.sin(a), r);
  }
  return d;
}

/** The top half of a circle, as an open arc (rainbow bands). */
export function arch(cx: number, cy: number, r: number): string {
  return `M${f(cx - r)} ${f(cy)}A${f(r)} ${f(r)} 0 0 1 ${f(cx + r)} ${f(cy)}`;
}
