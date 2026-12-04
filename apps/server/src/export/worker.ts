import { parentPort, workerData } from 'node:worker_threads';
import type { DiaryDoc, PrintProfile } from '@photo-diary/renderer';
import { isPlain, type ExportRequest } from './job.js';
import { inProcessRunner } from './runners.js';

/**
 * The export worker: makes one file from the diary it was given and reports progress and the result. It reads
 * the photos from the data folder and never opens the database.
 */
const a = workerData as {
  doc: DiaryDoc;
  request: ExportRequest;
  profile: PrintProfile;
  outFile: string;
  dataDir: string;
};
try {
  const result = await inProcessRunner(a.dataDir)({
    doc: a.doc,
    request: a.request,
    profile: a.profile,
    outFile: a.outFile,
    // The parent stops this worker from outside (terminate); inside it there is nothing to listen to.
    signal: new AbortController().signal,
    onProgress: (done, total) => parentPort?.postMessage({ type: 'progress', done, total }),
  });
  parentPort?.postMessage({ type: 'done', result });
} catch (e) {
  parentPort?.postMessage({
    type: 'error',
    message: (e as Error).message,
    plain: isPlain(e),
  });
}
