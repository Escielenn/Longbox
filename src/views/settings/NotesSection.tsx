/** Settings: turning notes and marginalia on or off, on every device at once. */
import { useAnnotationIndex } from '../../components/Annotations';
import { plural } from '../../lib/format';
import { routeHref } from '../../router';
import { STATE_DIR, useStore } from '../../store/store';
import { Choice, Section } from './common';

export function NotesSection() {
  const on = useStore((s) => s.state.settings.annotations === true);
  const setSettings = useStore((s) => s.setSettings);
  const index = useAnnotationIndex();
  const count = index.all.length;
  return (
    <Section
      title="Notes and marginalia"
      description="Write notes on issues and series, tag them, and export them with a citation for each issue. Turning this on or off does it on all your devices."
    >
      <div className="settings-row">
        <div>
          <strong>Notes</strong>
          <div className="muted">
            {on
              ? 'A small pen and a count under a cover says it has notes. Nothing is ever drawn on the cover.'
              : count
                ? `Off. Your ${plural(count, 'note')} stay saved and come back when you turn this on.`
                : 'Off. Nothing about notes shows anywhere in Longbox.'}
          </div>
        </div>
        <Choice
          label="Notes and marginalia"
          value={on ? 'on' : 'off'}
          options={[
            ['on', 'On'],
            ['off', 'Off'],
          ]}
          onChange={(v) => setSettings({ annotations: v === 'on' })}
        />
      </div>
      {on ? (
        <p className="muted">
          {count ? (
            <>
              {plural(count, 'note')} so far.{' '}
              <a className="text-link" href={routeHref({ name: 'notes' })}>
                See and export them
              </a>
              .{' '}
            </>
          ) : null}
          Saved in your Dropbox, in <code>{STATE_DIR}/annotations</code>, and in your backups.
        </p>
      ) : null}
    </Section>
  );
}
