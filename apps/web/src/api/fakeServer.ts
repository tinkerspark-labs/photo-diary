/** A stand-in for the diary server in tests: the same If-Match / 409 rules, and a record of every call. */
export interface Call {
  method: string;
  path: string;
  ifMatch?: string;
  keepalive?: boolean;
  body?: unknown;
}

export class FakeServer {
  docs = new Map<string, { rev: number; data: unknown; seq: number }>();
  calls: Call[] = [];
  /** Every saved version of every document, as the real server keeps them. */
  versions = new Map<string, { rev: number; data: unknown }[]>();
  private counter = 0;
  /** The server's change counter: the highest seq of any document (tests may set documents directly). */
  get seq(): number {
    return Math.max(this.counter, ...[...this.docs.values()].map((d) => d.seq), 0);
  }
  /** Status to answer every PUT with instead of the normal rules (401, 500...). */
  forceStatus: number | undefined;
  /** Throw as if the network were down. */
  down = false;
  /** Runs while a restore is being answered (a test types something at that moment). */
  duringRestore: (() => void) | undefined;

  fetch = async (path: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(path);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    this.calls.push({
      method: init.method ?? 'GET',
      path: url,
      ifMatch: headers['If-Match'],
      keepalive: init.keepalive,
      body,
    });
    if (this.down) throw new TypeError('network down');
    const json = (status: number, b: unknown) =>
      new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('/api/docs/') && init.method === 'PUT') {
      if (this.forceStatus) return json(this.forceStatus, { error: 'Forced.' });
      const key = decodeURIComponent(url.slice('/api/docs/'.length));
      const cur = this.docs.get(key);
      if (Number(headers['If-Match']) !== (cur?.rev ?? 0))
        return json(409, {
          error: 'Updated on another device.',
          current: { rev: cur?.rev ?? 0, data: cur?.data ?? null },
        });
      const rev = (cur?.rev ?? 0) + 1;
      this.docs.set(key, { rev, data: body.data, seq: (this.counter = this.seq + 1) });
      this.versions.set(key, [...(this.versions.get(key) ?? []), { rev, data: body.data }]);
      return json(200, { rev, seq: this.counter, warnings: [] });
    }
    const hist = /^\/api\/docs\/([^/]+)\/history(?:\/(\d+))?$/.exec(url);
    if (hist) {
      const key = decodeURIComponent(hist[1]!);
      const list = this.versions.get(key) ?? [];
      if (!hist[2])
        return json(200, {
          versions: [...list]
            .reverse()
            .map((v) => ({ rev: v.rev, savedAt: '2026-11-18T05:00:00.000Z', device: null })),
        });
      const v = list.find((x) => x.rev === Number(hist[2]));
      return v ? json(200, { rev: v.rev, data: v.data }) : json(404, { error: 'No.' });
    }
    const rest = /^\/api\/docs\/([^/]+)\/restore$/.exec(url);
    if (rest && init.method === 'POST') {
      const key = decodeURIComponent(rest[1]!);
      const cur = this.docs.get(key);
      if (body.baseRev !== (cur?.rev ?? 0))
        return json(409, {
          error: 'Updated on another device.',
          current: { rev: cur?.rev ?? 0, data: cur?.data ?? null },
        });
      this.duringRestore?.();
      const old = (this.versions.get(key) ?? []).find((v) => v.rev === body.rev);
      if (!old) return json(404, { error: 'No.' });
      const rev = (cur?.rev ?? 0) + 1;
      this.docs.set(key, { rev, data: old.data, seq: (this.counter = this.seq + 1) });
      this.versions.set(key, [...(this.versions.get(key) ?? []), { rev, data: old.data }]);
      return json(200, { rev, seq: this.counter });
    }
    const m = /^\/api\/diaries\/([^/]+)\/docs\?since=(\d+)$/.exec(url);
    if (m) {
      const since = Number(m[2]);
      return json(200, {
        diary: {
          id: m[1],
          year: 2027,
          startMonth: 1,
          orientation: 'portrait',
          coverMode: 'combined',
          notesPages: 4,
          themeId: 'classic',
          title: 'Test',
          status: 'active',
        },
        docs: [...this.docs]
          .filter(([, d]) => d.seq > since)
          .map(([key, d]) => ({ key, rev: d.rev, data: d.data, seq: d.seq })),
        seq: this.seq,
      });
    }
    return json(404, { error: 'No such thing.' });
  };

  puts = () => this.calls.filter((c) => c.method === 'PUT');
}
