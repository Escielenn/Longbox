/** What the reader shows while a comic downloads and opens, or why it didn't. */
import { bytes } from '../../lib/format';
import { closeReader } from '../../router';
import { useComicArchive } from '../useComicArchive';

export function ReaderLoading({
  status,
  cover,
  title,
  fileSize,
  onConfirm,
}: {
  status: ReturnType<typeof useComicArchive>['status'];
  cover: string | undefined;
  title: string;
  fileSize: number;
  onConfirm: () => void;
}) {
  return (
    <div className="reader-loading">
      {cover ? <img className="reader-loading-cover" src={cover} alt="" /> : null}
      <div className="reader-message" role="status">
        <h2>{title}</h2>
        {status.phase === 'downloading' ? (
          <>
            <div className="meter meter-light" role="progressbar" aria-valuemin={0} aria-valuemax={status.total || fileSize} aria-valuenow={status.loaded}>
              <span style={{ width: `${Math.round((status.loaded / Math.max(1, status.total || fileSize)) * 100)}%` }} />
            </div>
            <p>
              Downloading {bytes(status.loaded)} of {bytes(status.total || fileSize)}
            </p>
          </>
        ) : status.phase === 'confirm' ? (
          <>
            <p>
              This comic is {bytes(status.size)}. Opening a file this big can take more memory than a phone browser allows, which may close the tab. It’s
              safer on a computer.
            </p>
            <div className="button-row">
              <button type="button" className="button button-primary" onClick={onConfirm} autoFocus>
                Open anyway
              </button>
              <button type="button" className="button" onClick={closeReader}>
                Cancel
              </button>
            </div>
          </>
        ) : status.phase === 'error' ? (
          <>
            <p className="reader-error">{status.message}</p>
            <div className="button-row">
              <button type="button" className="button" onClick={() => window.location.reload()}>
                Try again
              </button>
              <button type="button" className="button" onClick={closeReader}>
                Close
              </button>
            </div>
          </>
        ) : (
          <p>Opening</p>
        )}
      </div>
    </div>
  );
}
