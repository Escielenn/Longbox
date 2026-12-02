/**
 * Starting up and signing in: reading the cached library, connecting Dropbox
 * (directly, or through a Longbox account), and letting go of it again.
 */
import { readCode } from '../../lib/account/codes';
import { hasAccountSession, LINK_NOTICE_KEY, providerReturnKind } from '../../lib/account/config';
import { dropbox } from '../../lib/dropbox/api';
import { AuthError, beginSignIn, completeSignInFromUrl, getAppKey, loadTokens, revokeToken, setAppKey } from '../../lib/dropbox/auth';
import { isSyncedCollection, isSyncedLists, isSyncedMeta, isSyncedState } from '../../lib/merge';
import { kvGet, kvSet } from '../../lib/storage';
import { emptyAnnotations, emptyCollection, emptyLists, emptyMeta, emptyState, type FileEntry, type SyncedAnnotations, type SyncedCollection, type SyncedLists, type SyncedMeta, type SyncedState } from '../../lib/types';
import { isSyncedAnnotations } from '../../lib/annotations';
import { messageOf } from './errors';
import { OWNER_KEY, type SyncEngine } from './sync';
import type { Account, Member, Store, StoreActions, StoreData } from './types';

export interface SessionContext {
  get(): Store;
  set(partial: Partial<StoreData>): void;
  sync: Pick<SyncEngine, 'pullRemote' | 'rebuildNow' | 'setSync' | 'hasUnsaved' | 'session' | 'cacheLoaded'>;
  /** Drop everything cached for the Dropbox account this device was using. */
  forgetLocalLibrary(): Promise<void>;
  /** A week since the last backup in Dropbox: another, once this device has caught up. */
  scheduleWeeklyBackup(): void;
}

type SessionActions = Pick<
  StoreActions,
  | 'boot'
  | 'saveAppKey'
  | 'connect'
  | 'signOut'
  | 'loadMember'
  | 'signInWithPasskey'
  | 'signInWithProvider'
  | 'signInWithCode'
  | 'accountSignedIn'
  | 'keepDropboxWithAccount'
  | 'useAccountDropbox'
  | 'removeDropboxFromAccount'
>;

/** The account code, loaded only on a device that uses an account. */
const accountCode = () => import('../../lib/account/client');

export function sessionActions({ get, set, sync, forgetLocalLibrary, scheduleWeeklyBackup }: SessionContext): SessionActions {
  /** Has this device's library anything in it worth keeping apart from another account's? */
  function holdsLibrary(): boolean {
    const { files, state, meta, collection, lists, annotations } = get();
    return (
      Object.keys(annotations.notes).length > 0 ||
      Object.keys(lists.lists).length > 0 ||
      files.length > 0 ||
      Object.keys(state.reading).length > 0 ||
      Object.keys(state.comicOverrides).length > 0 ||
      Object.keys(meta.comics).length > 0 ||
      Object.keys(collection.notes).length > 0
    );
  }

  /**
   * Read the Dropbox the signed-in Longbox account keeps. False when it has
   * none yet, or the account can't be reached (authError says why).
   */
  async function takeAccountDropbox(): Promise<boolean> {
    const acct = await accountCode();
    try {
      const t = await acct.dropboxToken();
      dropbox.setTokens({ accessToken: t.accessToken, expiresAt: t.expiresAt, refreshToken: '', accountId: t.accountId, viaAccount: true });
      return true;
    } catch (err) {
      if (err instanceof acct.AccountError && err.code === 'dropbox_not_linked') return false;
      if (err instanceof acct.AccountError && err.signedOut) {
        await acct.signOutHere();
        set({ member: null, authError: 'Your Longbox account was signed out on this device. Sign in again, with a sign-in code from a device that’s still signed in.' });
        return false;
      }
      set({ authError: messageOf(err) });
      return false;
    }
  }

  /** Hand this device's own Dropbox connection to the account; the device then reads it through the account. */
  async function linkThisDropbox(): Promise<void> {
    const tokens = loadTokens();
    const appKey = getAppKey();
    if (!tokens?.refreshToken || !appKey) throw new Error('This device isn’t connected to Dropbox itself, so there’s nothing to keep.');
    const acct = await accountCode();
    const t = await acct.linkDropbox(tokens.refreshToken, appKey);
    dropbox.setTokens({ accessToken: t.accessToken, expiresAt: t.expiresAt, refreshToken: '', accountId: t.accountId, viaAccount: true });
  }

  async function startSession() {
    let gen = sync.session();
    try {
      const acct = await dropbox.account();
      if (gen !== sync.session()) return;
      // The library cached here belongs to one account. Connecting a different one starts
      // from that account's own Dropbox copy, never this device's leftovers.
      const owner = await kvGet<string>(OWNER_KEY);
      const cached = get().account ?? (await kvGet<Account>('account'));
      // No owner and no account on record but a library cached anyway: nothing proves it's this
      // account's, so it's treated as someone else's (the Dropbox copy is the one to trust).
      const different = owner
        ? owner !== acct.account_id
        : cached?.email
          ? cached.email.toLowerCase() !== acct.email.toLowerCase()
          : holdsLibrary();
      if (different) {
        await forgetLocalLibrary();
        set({ phase: 'boot' });
      }
      gen = sync.session();
      const account = { name: acct.name.display_name, email: acct.email };
      set({ account });
      void kvSet('account', account);
      void kvSet(OWNER_KEY, acct.account_id);
      await sync.pullRemote();
      if (gen !== sync.session()) return;
      const roots = get().state.settings.roots;
      set({ phase: roots.length ? 'ready' : 'folders' });
      if (roots.length) await get().rescan();
      // A week since the last backup in Dropbox: another, once this device has caught up.
      if (roots.length) scheduleWeeklyBackup();
    } catch (err) {
      if (gen !== sync.session()) return;
      if (err instanceof AuthError) {
        set({ phase: 'signed-out', authError: err.message });
        return;
      }
      sync.setSync({ status: 'offline', error: null });
      if (get().phase === 'boot') set({ phase: get().state.settings.roots.length ? 'ready' : 'folders' });
    }
  }

  /** Google or Apple just sent the browser back: finish signing in (or linking) before anything else reads the address. */
  async function completeProviderReturn(): Promise<void> {
    const kind = providerReturnKind();
    if (!kind) return;
    const notice = (text: string, tone: 'info' | 'error') => {
      try {
        window.sessionStorage.setItem(LINK_NOTICE_KEY, JSON.stringify({ text, tone }));
      } catch {
        /* storage unavailable */
      }
    };
    const acct = await accountCode();
    try {
      await acct.completeProviderReturn();
      if (kind === 'link') {
        notice('Linked. You can sign in with it on any device now.', 'info');
        return;
      }
      // Signed in to Supabase, but only a Longbox member's sign-in counts.
      if (!(await get().loadMember()))
        set({ authError: 'That account isn’t part of a Longbox account yet. Sign in another way (a sign-in code from a device that’s signed in), then link it in Settings, Longbox account.' });
    } catch (err) {
      if (err instanceof acct.AccountError && err.code === 'cancelled') return;
      if (kind === 'link') notice(messageOf(err), 'error');
      else set({ authError: messageOf(err) });
    }
  }

  return {
    async boot() {
      if (providerReturnKind()) await completeProviderReturn();
      try {
        const tokens = await completeSignInFromUrl();
        if (tokens) {
          dropbox.setTokens(tokens);
          // Connected for a Longbox account: the account keeps the connection, for every device.
          if (hasAccountSession()) await linkThisDropbox();
        }
      } catch (err) {
        set({ authError: messageOf(err) });
      }
      // Signed in to a Longbox account but not connected here: read the account's Dropbox.
      if (!dropbox.signedIn && hasAccountSession()) await takeAccountDropbox();
      // Signed in to a different account than the one this library was cached for: start clean.
      const owner = await kvGet<string>(OWNER_KEY);
      if (owner && dropbox.accountId && owner !== dropbox.accountId) await forgetLocalLibrary();

      const [files, cursors, state, meta, account, lastScan, collection, lists, annotations] = await Promise.all([
        kvGet<FileEntry[]>('files'),
        kvGet<Record<string, string>>('cursors'),
        kvGet<SyncedState>('state'),
        kvGet<SyncedMeta>('meta'),
        kvGet<Account>('account'),
        kvGet<number>('lastScan'),
        kvGet<SyncedCollection>('collection'),
        kvGet<SyncedLists>('lists'),
        kvGet<SyncedAnnotations>('annotations'),
      ]);
      set({
        files: files ?? [],
        cursors: cursors ?? {},
        state: state && isSyncedState(state) ? state : emptyState(),
        meta: meta && isSyncedMeta(meta) ? meta : emptyMeta(),
        collection: collection && isSyncedCollection(collection) ? collection : emptyCollection(),
        lists: lists && isSyncedLists(lists) ? lists : emptyLists(),
        annotations: annotations && isSyncedAnnotations(annotations) ? annotations : emptyAnnotations(),
        account: account ?? null,
        scan: { ...get().scan, lastScan: lastScan ?? null },
      });
      {
        const loaded = get();
        // Only what came from the device counts as saved there; a fresh start writes everything once.
        sync.cacheLoaded({
          files: files ? loaded.files : undefined,
          cursors: cursors ? loaded.cursors : undefined,
          state: state && isSyncedState(state) ? loaded.state : undefined,
          meta: meta && isSyncedMeta(meta) ? loaded.meta : undefined,
          collection: collection && isSyncedCollection(collection) ? loaded.collection : undefined,
          lists: lists && isSyncedLists(lists) ? loaded.lists : undefined,
          annotations: annotations && isSyncedAnnotations(annotations) ? loaded.annotations : undefined,
        });
      }
      sync.rebuildNow();

      if (!dropbox.signedIn) {
        // Without an app key (or an account to give one), the first screen offers both.
        set({ phase: getAppKey() || hasAccountSession() ? 'signed-out' : 'setup' });
        return;
      }
      // Show the cached library straight away; Dropbox catches up in the background.
      if (get().files.length && get().state.settings.roots.length) set({ phase: 'ready' });
      await startSession();
    },

    saveAppKey(key) {
      setAppKey(key);
      set({ phase: dropbox.signedIn ? 'ready' : 'signed-out', authError: null });
    },

    async connect() {
      // A device signed in to a Longbox account connects with the account's app key.
      let key = getAppKey() ?? get().member?.appKey ?? null;
      if (!key && hasAccountSession()) key = (await get().loadMember())?.appKey ?? null;
      if (!key) {
        set({ phase: 'setup' });
        return;
      }
      set({ authError: null });
      await beginSignIn(key);
    },

    async signOut(force = false) {
      await get().flush();
      // Most metadata can be looked up again; reading state, corrections, ratings, bookmarks,
      // chosen covers and storylines can't.
      if (!force && sync.hasUnsaved()) return 'unsaved';
      // A connection the Longbox account keeps serves its other devices too: only this one lets go.
      if (!dropbox.viaAccount) {
        try {
          await revokeToken(await dropbox.accessToken());
        } catch {
          /* already invalid */
        }
      }
      dropbox.setTokens(null);
      await forgetLocalLibrary();
      if (hasAccountSession()) await (await accountCode()).signOutHere();
      set({ phase: getAppKey() ? 'signed-out' : 'setup', account: null, member: null, authError: null });
      return 'done';
    },

    async loadMember() {
      if (!hasAccountSession()) {
        if (get().member) set({ member: null });
        return null;
      }
      const acct = await accountCode();
      try {
        const me = await acct.me();
        const member: Member = { name: me.member.name, email: me.user.email, role: me.member.role, dropbox: me.dropbox, appKey: me.appKey };
        set({ member });
        return member;
      } catch (err) {
        if (err instanceof acct.AccountError && err.signedOut) {
          await acct.signOutHere();
          set({ member: null });
          return null;
        }
        throw err;
      }
    },

    async signInWithPasskey() {
      set({ authError: null });
      await (await accountCode()).signInWithPasskey();
      await get().accountSignedIn();
    },

    async signInWithProvider(provider) {
      set({ authError: null });
      // Leaves the page: the sign-in finishes in boot(), when Google or Apple send the browser back.
      await (await accountCode()).signInWithProvider(provider);
    },

    async signInWithCode(input) {
      const read = readCode(input);
      if (!read) throw new Error('That isn’t a whole sign-in code. A code has 8 letters and numbers, like K7QM-4XWD.');
      set({ authError: null });
      const acct = await accountCode();
      if ((await acct.checkInvite(read.code)).kind === 'join') return 'join';
      await acct.acceptInvite(read.code);
      await get().accountSignedIn();
      return 'signed-in';
    },

    async accountSignedIn() {
      const member = await get().loadMember();
      if (!member) return;
      // Connected here already: that stays until the person chooses to keep it with the account.
      if (dropbox.signedIn) return;
      if (member.dropbox && (await takeAccountDropbox())) {
        await get().boot();
        return;
      }
      set({ phase: getAppKey() || member.appKey ? 'signed-out' : 'setup' });
    },

    async keepDropboxWithAccount() {
      await linkThisDropbox();
      await get().loadMember();
    },

    async useAccountDropbox() {
      await get().flush();
      const own = loadTokens();
      if (own && !own.viaAccount) {
        try {
          await revokeToken(await dropbox.accessToken());
        } catch {
          /* already invalid */
        }
      }
      dropbox.setTokens(null);
      if (await takeAccountDropbox()) await get().boot();
      else set({ phase: 'signed-out' });
    },

    async removeDropboxFromAccount() {
      await get().flush();
      await (await accountCode()).unlinkDropbox();
      if (dropbox.viaAccount) {
        dropbox.setTokens(null);
        await forgetLocalLibrary();
        set({ phase: 'signed-out', account: null });
      }
      await get().loadMember();
    },
  };
}
