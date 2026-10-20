/** Settings, Dropbox: what another device needs, and how to make that just Connect Dropbox. */
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { configuredAppKey, getAppKey } from '../../lib/dropbox/auth';
import { suggestHomeScreen } from '../../lib/device';

/** The Home Screen tip for Safari on an iPad or iPhone. */
export function HomeScreenTip() {
  if (!suggestHomeScreen()) return null;
  return (
    <p className="notice home-screen-tip">
      <Icon name="alert" size={18} /> On an iPad or iPhone, add Longbox to your Home Screen (Share, then Add to Home Screen) and open it from there. Safari clears a
      website’s data after a week without a visit, which signs Longbox out of Dropbox; a Home Screen app keeps its own.
    </p>
  );
}

export function OtherDevices() {
  const builtIn = configuredAppKey();
  const key = builtIn ? null : getAppKey();
  return (
    <>
      {builtIn ? (
        <p className="muted">
          On another device, open Longbox and choose Connect Dropbox: your library, reading and settings all come from your Dropbox.
        </p>
      ) : key ? (
        <div className="notice other-devices">
          <p>
            <strong>Other devices ask for your Dropbox app key.</strong> Build it into Longbox once and they won’t: in your Vercel project, add an environment variable
            named <code>VITE_DROPBOX_APP_KEY</code> with the value <code>{key}</code>, then redeploy. After that, another device only needs Connect Dropbox.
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
