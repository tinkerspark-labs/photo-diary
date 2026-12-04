import fs from 'node:fs/promises';
import path from 'node:path';
import { fontOverridesOf } from '@photo-diary/renderer';
import { Worker } from 'node:worker_threads';
import { runExportJob, ExportError, type ExportJobResult } from './job.js';
import type { ExportRunner } from './jobs.js';
import { ServerAssets } from './pdf.js';
import type { ImageBytes } from './pipeline.js';
import { FontUnavailableError, loadOverrideFonts } from '../fonts/families.js';
import { loadPresetFonts } from '../fonts/library.js';

/** Reads a photo's print copy from the data folder. Only well-formed ids are looked up, so an id can't wander elsewhere. */
export function printBytesFrom(dataDir: string): ImageBytes {
  return async (id) => {
    if (!/^i_[a-f0-9]{20}$/.test(id))
      throw new ExportError(
        'A photo in the diary isn’t in the photo library any more. Choose another photo for it.',
      );
    try {
      return await fs.readFile(path.join(dataDir, 'images', id, 'print.jpg'));
    } catch {
      throw new ExportError(
        'A photo used in the diary can’t be found, so the export can’t be made. Choose another photo for it.',
      );
    }
  };
}

/** Runs the export in this process, on the shared fonts. Used by tests, and inside the worker. */
export function inProcessRunner(
  dataDir: string,
  loadBytes: ImageBytes = printBytesFrom(dataDir),
  fetchFn?: typeof fetch,
): ExportRunner {
  return async ({ doc, request, profile, outFile, onProgress }) => {
    const fonts = loadPresetFonts();
    try {
      // A font she picked in the settings is downloaded first if it isn't here yet, so the file is made with the
      // same fonts the preview showed.
      await loadOverrideFonts(dataDir, fontOverridesOf(doc), fonts, fetchFn);
    } catch (e) {
      if (e instanceof FontUnavailableError) throw new ExportError(e.message);
      throw e;
    }
    return runExportJob({
      doc,
      request,
      profile,
      assets: new ServerAssets(fonts),
      loadBytes,
      outFile,
      onProgress,
    });
  };
}

/** Where the worker's code is: the compiled file in the image, or the source file when running from TypeScript. */
function workerFile(): URL {
  const here = import.meta.url;
  return new URL(here.endsWith('.ts') ? './worker.ts' : './worker.js', here);
}

/**
 * Runs each export in a worker thread, so a long export never holds up the rest of the app. The worker gets the
 * diary as plain data and reads the photos itself; it never touches the database.
 */
/** An export that takes longer than this is stopped (a full diary takes about half a minute on the NAS). */
export const EXPORT_TIMEOUT_MS = 30 * 60 * 1000;

export function workerRunner(dataDir: string, timeoutMs = EXPORT_TIMEOUT_MS): ExportRunner {
  return ({ doc, request, profile, outFile, onProgress, signal }) =>
    new Promise<ExportJobResult>((resolve, reject) => {
      const worker = new Worker(workerFile(), {
        workerData: { doc, request, profile, outFile, dataDir },
      });
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn();
      };
      const stop = (message: string) => {
        void worker.terminate();
        fs.rm(`${outFile}.part`, { force: true }).catch(() => undefined);
        done(() => reject(new ExportError(message)));
      };
      const timer = setTimeout(
        () =>
          stop(
            'The export took too long and was stopped. Try again, and if it keeps happening tell whoever looks after the diary.',
          ),
        timeoutMs,
      );
      signal.addEventListener(
        'abort',
        () => stop('The export was stopped because the diary was shut down. Try again.'),
        { once: true },
      );
      worker.on('message', (m: { type: string; [k: string]: unknown }) => {
        if (m.type === 'progress') onProgress(m.done as number, m.total as number);
        else if (m.type === 'done') done(() => resolve(m.result as ExportJobResult));
        else if (m.type === 'error')
          done(() =>
            reject(m.plain ? new ExportError(String(m.message)) : new Error(String(m.message))),
          );
      });
      worker.on('error', (e) => done(() => reject(e)));
      worker.on('exit', (code) =>
        done(() => reject(new Error(`The export worker stopped (code ${code}).`))),
      );
    });
}
