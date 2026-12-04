import { api } from './client.js';

export interface Version {
  rev: number;
  savedAt: string;
  device: string | null;
}

/** The saved versions of one document, newest first (DD-23). */
export async function listVersions(key: string): Promise<Version[]> {
  const res = await api(`/api/docs/${encodeURIComponent(key)}/history`);
  if (!res.ok) throw new Error('The history couldn’t be read.');
  return ((await res.json()) as { versions: Version[] }).versions;
}

/** What a document held at one version. */
export async function readVersion(key: string, rev: number): Promise<unknown> {
  const res = await api(`/api/docs/${encodeURIComponent(key)}/history/${rev}`);
  if (!res.ok) throw new Error('That version couldn’t be read.');
  return ((await res.json()) as { data: unknown }).data;
}

/**
 * The version just before the current one, or undefined when there isn't one. `versions` is newest first and
 * `currentRev` is the revision on screen.
 */
export function previousVersion(versions: Version[], currentRev: number): Version | undefined {
  const i = versions.findIndex((v) => v.rev === currentRev);
  return i >= 0 ? versions[i + 1] : undefined;
}

/** "Mon 2 Nov, 4:15 pm" in the browser's own clock. */
export function whenLabel(iso: string, now = new Date()): string {
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
  const same = d.toDateString() === now.toDateString();
  return same ? `Today, ${time}` : `${day}, ${time}`;
}
