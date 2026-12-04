#!/usr/bin/env node
// Pushes a released image to the private registry (DD-28, G-26).
//
// `npm run release` only builds and tags. This is the owner's own way to publish, and it is built so a script can't run
// it by accident: it needs a person at a terminal, who must type the version number back to confirm. Without a
// terminal it refuses and pushes nothing. (Since 3 Dec 2026 the assistant may also push, with `docker push` for that
// one version, but only after the owner says "push <version>" in chat; see G-26.)
//
// Usage (in a terminal): npm run push-image -- 1.0.0
import { spawnSync } from 'node:child_process';
import readline from 'node:readline';

export const IMAGE = 'ghcr.io/tinkerspark-labs/photo-diary';

export async function pushImage({
  argv,
  isTTY,
  ask,
  docker,
  out = console.log,
  err = console.error,
}) {
  const version = argv[0] ?? '';
  if (!/^\d+\.\d+\.\d+(-rc\d+)?$/.test(version)) {
    err('Usage: npm run push-image -- <version>   (for example 1.0.0, or 0.3.0-rc1)');
    return 1;
  }
  if (!isTTY) {
    err(
      'Pushing needs a person at a terminal, so it was not done. Open a terminal yourself and run:\n' +
        `  npm run push-image -- ${version}`,
    );
    return 2;
  }
  const have = docker(['image', 'inspect', `${IMAGE}:${version}`]);
  if (have !== 0) {
    err(
      `There is no local image ${IMAGE}:${version}. Build it first with: npm run release -- ${version}`,
    );
    return 1;
  }
  out(`This will upload ${IMAGE}:${version} to GitHub (ghcr.io).`);
  const typed = (
    await ask(`Type the version number (${version}) to go ahead, or anything else to cancel: `)
  ).trim();
  if (typed !== version) {
    out('Cancelled. Nothing was pushed.');
    return 3;
  }
  const code = docker(['push', `${IMAGE}:${version}`], true);
  if (code !== 0) {
    err(
      'The push did not finish. If it said "denied", log in first: docker login ghcr.io -u <your GitHub username> (the token needs write:packages).',
    );
    return 4;
  }
  out(
    `Pushed ${IMAGE}:${version}. In Portainer set PHOTO_DIARY_TAG=${version}, tick "Re-pull image", and update the stack.`,
  );
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const code = await pushImage({
    argv: process.argv.slice(2),
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask: (q) => new Promise((resolve) => rl.question(q, resolve)),
    docker: (args, show = false) =>
      spawnSync('docker', args, { stdio: show ? 'inherit' : 'ignore' }).status ?? 1,
  });
  rl.close();
  process.exit(code);
}
