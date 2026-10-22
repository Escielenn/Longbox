/** Settings, Dropbox: what another device needs, and how to make that just Connect Dropbox. */
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { configuredAppKey, getAppKey } from '../../lib/dropbox/auth';
import { suggestHomeScreen } from '../../lib/device';
import { dropbox } from '../../lib/dropbox/api';
import { useStore } from '../../store/store';

/** The Home Screen tip for Safari on an iPad or iPhone. */
export function HomeScreenTip() {
  if (!suggestHomeScreen()) return null;
  return (
    <p className="notice home-screen-tip">
      <Icon name="alert" size={18} /> On an iPad or iPhone, add Longbox to your Home Screen first (Share, then Add to Home Screen), then open it from there to sign
      in. A Home Screen app keeps its own data, apart from Safari, and Safari clears a website’s data after a week without a visit.
    </p>
  );
}

export function OtherDevices() {
  const builtIn = configuredAppKey();
  const key = builtIn ? null : getAppKey();
  const member = useStore((s) => s.member);
  return (
    <>
      {dropbox.viaAccount || member?.dropbox ? (
        <p className="muted">
          On another device, open Longbox and sign in with a code from Settings, Longbox account: your account brings your Dropbox, your library and your reading.
        </p>
      ) : builtIn ? (
        <p className="muted">
          On another device, open Longbox and choose Connect Dropbox: your library, reading and settings all come from your Dropbox.
        </p>
      ) : key ? (
        <div className="notice other-devices">
          <p>
            <strong>Other devices ask for your Dropbox app key.</strong> Keep this device’s Dropbox with a Longbox account (above) and they won’t: they sign in with a
            code instead. Or build the key into Longbox: in your Vercel project, add an environment variable named <code>VITE_DROPBOX_APP_KEY</code> with the value{' '}
            <code>{key}</code>, then redeploy.
          </p>
          <button
            type="button"
            className="button button-small"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(key);
                toast('App key copied');
              } catch {
                toast('Couldn’t reach the clipboard here', 'error');
              }
            }}
          >
            Copy the key
          </button>
        </div>
      ) : null}
      <HomeScreenTip />
    </>
  );
}
