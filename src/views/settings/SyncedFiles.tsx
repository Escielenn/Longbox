/** Settings, Dropbox: how big Longbox's own files there are, with a word long before metadata.json nears Dropbox's limit. */
import { Icon } from '../../components/Icon';
import { bytes } from '../../lib/format';
import { META_WARN_BYTES } from '../../lib/metaPrune';
import { useStore } from '../../store/store';

export function SyncedFiles() {
  const sizes = useStore((s) => s.sync.sizes);
  if (sizes?.meta == null) return null;
  const total = (sizes.state ?? 0) + sizes.meta + (sizes.collection ?? 0) + (sizes.lists ?? 0);
  return (
    <>
      <p className="muted synced-sizes">
        Longbox’s files there come to {bytes(total)}; {bytes(sizes.meta)} of that is <code>metadata.json</code>, what Longbox learned by looking inside your
        comics. A comic’s part of it goes a month after the file leaves your folders.
      </p>
      {sizes.meta >= META_WARN_BYTES ? (
        <p className="notice" role="status">
          <Icon name="alert" size={18} /> <code>metadata.json</code> is {bytes(sizes.meta)}. Dropbox takes files up to 150 MB from Longbox, and past that this
          one couldn’t be saved.
        </p>
      ) : null}
    </>
  );
}
