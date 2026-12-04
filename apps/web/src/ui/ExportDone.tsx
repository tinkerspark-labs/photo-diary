import { SELF_SERVE_MB, describeSize, fileUrl, type ExportView } from '../api/exports.js';

export function when(iso?: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-AU', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function Done({ job, instruction }: { job: ExportView; instruction: string }) {
  const mb = job.bytes / (1024 * 1024);
  return (
    <div style={{ marginTop: '1rem' }} role="status">
      <p>
        <strong>Ready.</strong> {job.fileName} · {job.total} pages · {describeSize(job.bytes)}
      </p>
      <p>
        <a className="btn btn--primary" href={fileUrl(job.id)} download>
          Download the file
        </a>
      </p>
      {window.location.protocol === 'http:' && (
        <p className="hint">
          If your phone says the file can’t be downloaded securely, tap <strong>Keep</strong>. The
          file comes from your own diary and is safe.
        </p>
      )}
      <p>{instruction}</p>
      {mb > SELF_SERVE_MB && (
        <p className="notice notice--info">
          This file is over {SELF_SERVE_MB} MB, so it can’t be printed on the self-serve machines.
          Order it online or at the counter.
        </p>
      )}
      {job.notes.map((n, i) => (
        <p key={i} className="notice notice--info">
          {n}
        </p>
      ))}
      {job.warnings.length > 0 && (
        <div className="notice" role="status">
          <div>
            <p>
              <strong>
                The file was made, with {job.warnings.length} thing
                {job.warnings.length === 1 ? '' : 's'} to look at:
              </strong>
            </p>
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {job.warnings.map((w, i) => (
                <li key={i}>{w.message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
