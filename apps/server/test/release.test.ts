import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');

describe('release builds and tags only (G-26)', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/release.sh'), 'utf8');
  const commands = script
    .split('\n')
    .filter((l) => !l.trim().startsWith('#') && !l.trim().startsWith('echo'));
  it('runs no push and no login, and says nothing was pushed', () => {
    expect(commands.join('\n')).not.toMatch(/\bpush\b|\blogin\b/);
    expect(commands.join('\n')).toMatch(/docker build/);
    expect(script).toContain('nothing has been pushed');
  });
});

describe('push-image needs a person at a terminal (G-26)', () => {
  // A fake `docker` that records what it was asked to do, so nothing real can be pushed.
  function run(args: string[], input?: string) {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-fakedocker-'));
    const log = path.join(bin, 'calls.log');
    fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$@" >> "${log}"\nexit 0\n`, {
      mode: 0o755,
    });
    const r = spawnSync('node', [path.join(root, 'scripts/push-image.mjs'), ...args], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      input,
      encoding: 'utf8',
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    fs.rmSync(bin, { recursive: true, force: true });
    return { ...r, calls };
  }

  it('refuses without a terminal, says how to do it, and pushes nothing', () => {
    const r = run(['1.2.3'], 'y\n1.2.3\n');
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('needs a person at a terminal');
    expect(r.stderr).toContain('npm run push-image -- 1.2.3');
    expect(r.calls).toBe('');
  });
  it('even if the right version is piped in', () => {
    const r = run(['1.2.3'], '1.2.3\n');
    expect(r.status).toBe(2);
    expect(r.calls).not.toContain('push');
  });
  it('needs a proper version number', () => {
    expect(run(['latest']).status).toBe(1);
    expect(run([]).status).toBe(1);
    expect(run(['1.2.3-beta']).status).toBe(1);
  });
  it('accepts a release candidate such as 0.3.0-rc1', () => {
    // It gets as far as needing a terminal (status 2), which means the version itself was accepted.
    expect(run(['0.3.0-rc1']).status).toBe(2);
  });
  it('builds a release candidate without the latest tag, and a real release with it', () => {
    const sh = fs.readFileSync(path.join(root, 'scripts/release.sh'), 'utf8');
    expect(sh).toMatch(/-rc\*/);
    expect(sh).toContain('TAGS+=(-t "$IMAGE:latest")');
  });
  // The assistant's settings file is not part of the public copy, so this check only runs where it exists.
  it.skipIf(!fs.existsSync(path.join(root, '.claude/settings.json')))(
    'is on the ask list, so an assistant has to ask before running it',
    () => {
      const s = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8')) as {
        permissions: { ask: string[] };
      };
      expect(s.permissions.ask).toContain('Bash(npm run push-image*)');
    },
  );
});

describe('push-image, with a person at the terminal', () => {
  it('pushes only after the exact version is typed back, and cancels on anything else', async () => {
    const { pushImage } = await import(path.join(root, 'scripts/push-image.mjs'));
    const calls: string[][] = [];
    const base = {
      argv: ['1.2.3'],
      isTTY: true,
      out: () => undefined,
      err: () => undefined,
      docker: (a: string[]) => (calls.push(a), 0),
    };
    expect(await pushImage({ ...base, ask: async () => '1.2.4' })).toBe(3);
    expect(await pushImage({ ...base, ask: async () => '' })).toBe(3);
    expect(calls.some((c) => c[0] === 'push')).toBe(false);
    expect(await pushImage({ ...base, ask: async () => ' 1.2.3 ' })).toBe(0);
    expect(calls.filter((c) => c[0] === 'push')).toEqual([
      ['push', 'ghcr.io/tinkerspark-labs/photo-diary:1.2.3'],
    ]);
    // No local image: nothing to push, and it says so before asking.
    let asked = false;
    const code = await pushImage({
      ...base,
      docker: () => 1,
      ask: async () => ((asked = true), '1.2.3'),
    });
    expect([code, asked]).toEqual([1, false]);
  });
});
