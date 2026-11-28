/** Settings, Dropbox: how big Longbox's own files there are, with a word long before one of them nears Dropbox's limit. */
import { Icon } from '../../components/Icon';
import { bytes } from '../../lib/format';
import { META_WARN_BYTES } from '../../lib/metaPrune';
import { useStore } from '../../store/store';

export function SyncedFiles() {
  const sizes = useStore((s) => s.sync.sizes);
  if (sizes?.meta == null) return null;
  const total = (sizes.state ?? 0) + sizes.meta + (sizes.collection ?? 0) + (sizes.lists ?? 0) + (sizes.annotations ?? 0);
  const biggest = Math.max(sizes.metaLargest ?? 0, sizes.state ?? 0, sizes.collection ?? 0, sizes.lists ?? 0);
  return (
    <>
      <p className="muted synced-sizes">
        Longbox’s files there come to {bytes(total)}; {bytes(sizes.meta)} of that is what it learned from your comics and from ComicVine, kept in 17 parts
        so a change saves only its own part. A comic’s share goes a month after the file leaves your folders.
      </p>
      {biggest >= META_WARN_BYTES ? (
        <p className="notice" role="status">
          <Icon name="alert" size={18} /> One of Longbox’s files in Dropbox is {bytes(biggest)}. Dropbox takes files up to 150 MB from Longbox, and past that it
          couldn’t be saved.
        </p>
      ) : null}
    </>
  );
}
