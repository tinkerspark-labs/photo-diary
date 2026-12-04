import { execFileSync } from 'node:child_process';

/** Only the dev project is ever touched (G-24). */
export function compose(...args: string[]): void {
  execFileSync(
    'docker',
    [
      'compose',
      '-p',
      'photo-diary-dev',
      '-f',
      'docker-compose.dev.yml',
      '--env-file',
      '.env.dev',
      ...args,
    ],
    { stdio: 'inherit' },
  );
}
