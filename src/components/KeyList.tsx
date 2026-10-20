/** A list of keyboard shortcuts: the keys, then what they do. */
import type { Shortcut } from '../reader/keys';

export function KeyList({ keys }: { keys: Shortcut[] }) {
  return (
    <dl className="key-list">
      {keys.map((k) => (
        <div key={k.what} className="key-row">
          <dt>
            {k.show.map((s, i) => (
              <span key={s}>
                {i ? <span className="key-or"> or </span> : null}
                <kbd>{s}</kbd>
              </span>
            ))}
          </dt>
          <dd>{k.what}</dd>
        </div>
      ))}
    </dl>
  );
}
