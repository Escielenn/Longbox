/** Settings: turning notes and marginalia on or off, on every device at once. */
import { useAnnotationIndex } from '../../components/Annotations';
import { plural } from '../../lib/format';
import { routeHref } from '../../router';
import { STATE_DIR, useStore } from '../../store/store';
import { Choice, Section } from './common';

export function NotesSection() {
  const on = useStore((s) => s.state.settings.annotations === true);
  const setSettings = useStore((s) => s.setSettings);
  const boxes = useStore((s) => !!s.local.reader.noteBoxes);
  const style = useStore((s) => (s.state.settings.citationStyle === 'chicago' ? 'chicago' : 'mla'));
  const setReaderPrefs = useStore((s) => s.setReaderPrefs);
  const index = useAnnotationIndex();
  const count = index.all.length;
  return (
    <Section
      title="Notes and marginalia"
      description="Write notes on issues, series, pages and parts of pages, tag them, and export them with a citation for each issue. Turning this on or off does it on all your devices."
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
        <div className="settings-row">
          <div>
            <strong>Citation style</strong>
            <div className="muted">
              {style === 'chicago'
                ? 'Chicago 17 bibliography style, for example: Moore, Alan. “At Midnight, All the Agents . . .” Illustrated by Dave Gibbons. Watchmen, no. 1. DC Comics, September 1986.'
                : 'MLA 9, for example: Moore, Alan, writer. “At Midnight, All the Agents . . .” Illustrated by Dave Gibbons, Watchmen, no. 1, DC Comics, Sept. 1986.'}{' '}
              Used in the Markdown and PDF exports. The JSON export has both. This setting is the same on all your devices.
            </div>
          </div>
          <Choice
            label="Citation style"
            value={style}
            options={[
              ['mla', 'MLA 9'],
              ['chicago', 'Chicago 17'],
            ]}
            onChange={(v) => setSettings({ citationStyle: v === 'chicago' ? 'chicago' : undefined })}
          />
        </div>
      ) : null}
      {on ? (
        <div className="settings-row">
          <div>
            <strong>Boxes on the page</strong>
            <div className="muted">Outline the parts of a page your notes are about as soon as the reader opens. Otherwise they stay hidden until you choose Show boxes in the reader’s notes, or press O. This setting is for this device only.</div>
          </div>
          <Choice
            label="Boxes on the page"
            value={boxes ? 'show' : 'hide'}
            options={[
              ['show', 'Show'],
              ['hide', 'Hidden'],
            ]}
            onChange={(v) => setReaderPrefs({ noteBoxes: v === 'show' })}
          />
        </div>
      ) : null}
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
          Saved in your Dropbox, in <code>{STATE_DIR}/annotations</code>, and in your backups. Images of the parts of pages your notes are about are in <code>{STATE_DIR}/annotation-images</code>.
        </p>
      ) : null}
    </Section>
  );
}
