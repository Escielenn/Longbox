/**
 * The longbox Edge Function's entry: the real Supabase and Dropbox behind the
 * handler (handler.ts says what each request does). Deployed with JWT checking
 * off, since invite links are opened before anyone has an account; requests
 * that need a member check the caller's access token themselves.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.117.3';
import { DEFAULT_ORIGINS, handle, type AuthUser, type Deps, type DropboxAccount, type InviteRow, type MemberRow } from './handler.ts';

const URL_BASE = Deno.env.get('SUPABASE_URL')!;

function namedKey(env: string, legacy: string): string {
  try {
    const keys = JSON.parse(Deno.env.get(env) ?? '{}') as Record<string, string>;
    if (keys.default) return keys.default;
  } catch {
    /* fall back to the legacy key */
  }
  return Deno.env.get(legacy) ?? '';
}

const SECRET_KEY = namedKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY');
const PUBLISHABLE_KEY = namedKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');
const ORIGINS = (Deno.env.get('LONGBOX_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
// The key codes are hashed with: LONGBOX_CODE_SECRET if it's set, otherwise the project's secret key
// (which only this function has). Changing it only stops codes made before the change from working.
const CODE_SECRET = Deno.env.get('LONGBOX_CODE_SECRET') || SECRET_KEY || null;
if (!SECRET_KEY) throw new Error('longbox: the project secret key is missing');
/** No call out of this function waits longer than this. */
const OUTBOUND_TIMEOUT_MS = 10_000;
const timeout = () => AbortSignal.timeout(OUTBOUND_TIMEOUT_MS);

const admin = createClient(URL_BASE, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

const DROPBOX_TOKEN = 'https://api.dropboxapi.com/oauth2/token';
const DROPBOX_API = 'https://api.dropboxapi.com/2';

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? 'failed'}`);
}

const deps: Deps = {
  now: () => Date.now(),
  codeSecret: CODE_SECRET,

  attempts: {
    async failures(key, sinceIso) {
      const { count, error } = await admin.from('code_attempts').select('key', { count: 'exact', head: true }).eq('key', key).gte('at', sinceIso);
      if (error) fail('code attempts', error);
      return count ?? 0;
    },
    async fail(key, nowIso) {
      const { error } = await admin.from('code_attempts').insert({ key, at: nowIso });
      if (error) fail('note code attempt', error);
      // Old attempts don't count for anything; a day's worth is plenty to look back on.
      await admin.from('code_attempts').delete().lt('at', new Date(Date.parse(nowIso) - 24 * 60 * 60 * 1000).toISOString());
    },
  },

  log(event, data) {
    console.log(JSON.stringify({ longbox: event, at: new Date().toISOString(), ...data }));
  },

  async userFromToken(token) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return null;
    return { id: data.user.id, email: data.user.email ?? null };
  },

  async passkeysEnabled() {
    try {
      const res = await fetch(`${URL_BASE}/auth/v1/passkeys/authentication/options`, {
        method: 'POST',
        headers: { apikey: PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
        body: '{}',
        signal: timeout(),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  db: {
    async member(userId) {
      const { data, error } = await admin.from('members').select('*').eq('user_id', userId).maybeSingle();
      if (error) fail('member', error);
      return (data as MemberRow | null) ?? null;
    },
    async members() {
      const { data, error } = await admin.from('members').select('*').order('created_at');
      if (error) fail('members', error);
      return (data ?? []) as MemberRow[];
    },
    async insertMember(row) {
      const { error } = await admin.from('members').insert(row);
      if (error) fail('insert member', error);
    },
    async findInvite(codeHash) {
      const { data, error } = await admin.from('invites').select('*').eq('code_hash', codeHash).maybeSingle();
      if (error) fail('invite', error);
      return (data as InviteRow | null) ?? null;
    },
    async claimInvite(codeHash, nowIso) {
      const { data, error } = await admin
        .from('invites')
        .update({ used_at: nowIso })
        .eq('code_hash', codeHash)
        .is('used_at', null)
        .is('revoked_at', null)
        .gt('expires_at', nowIso)
        .select()
        .maybeSingle();
      if (error) fail('claim invite', error);
      return (data as InviteRow | null) ?? null;
    },
    async releaseInvite(id) {
      const { error } = await admin.from('invites').update({ used_at: null, used_by: null }).eq('id', id);
      if (error) fail('release invite', error);
    },
    async finishInvite(id, userId) {
      const { error } = await admin.from('invites').update({ used_by: userId }).eq('id', id);
      if (error) fail('finish invite', error);
    },
    async insertInvite(row) {
      const { data, error } = await admin.from('invites').insert(row).select().single();
      if (error) fail('insert invite', error);
      return data as InviteRow;
    },
    async invites() {
      const { data, error } = await admin.from('invites').select('*').order('created_at', { ascending: false }).limit(50);
      if (error) fail('invites', error);
      return (data ?? []) as InviteRow[];
    },
    async revokeInvite(id, nowIso) {
      const { error } = await admin.from('invites').update({ revoked_at: nowIso }).eq('id', id).is('used_at', null);
      if (error) fail('revoke invite', error);
    },
    async revokeOwnCodes(userId, nowIso) {
      const { error } = await admin
        .from('invites')
        .update({ revoked_at: nowIso })
        .eq('kind', 'recover')
        .eq('user_id', userId)
        .eq('created_by', userId)
        .is('used_at', null)
        .is('revoked_at', null)
        .gt('expires_at', nowIso);
      if (error) fail('revoke own codes', error);
    },
    async dropboxInfo(userId) {
      const { data, error } = await admin.from('dropbox_links').select('account_id, account_name, account_email, app_key, linked_at').eq('user_id', userId).maybeSingle();
      if (error) fail('dropbox link', error);
      return data ?? null;
    },
    async dropboxSecret(userId) {
      const { data, error } = await admin.rpc('lb_dropbox_secret', { p_user: userId });
      if (error) fail('dropbox secret', error);
      const row = (data as Array<{ refresh_token: string; app_key: string; account_id: string }> | null)?.[0];
      return row ? { refresh_token: row.refresh_token, app_key: row.app_key, account_id: row.account_id } : null;
    },
    async saveDropbox(userId, refreshToken, account: DropboxAccount, appKey) {
      const { error } = await admin.rpc('lb_save_dropbox', {
        p_user: userId,
        p_refresh_token: refreshToken,
        p_account_id: account.accountId,
        p_account_name: account.name,
        p_account_email: account.email,
        p_app_key: appKey,
      });
      if (error) fail('save dropbox', error);
    },
    async forgetDropbox(userId) {
      const { error } = await admin.from('dropbox_links').delete().eq('user_id', userId);
      if (error) fail('forget dropbox', error);
    },
    async setting(key) {
      const { data, error } = await admin.from('app_settings').select('value').eq('key', key).maybeSingle();
      if (error) fail('setting', error);
      return (data as { value: string } | null)?.value ?? null;
    },
    async setSetting(key, value) {
      const { error } = await admin.from('app_settings').upsert({ key, value, updated_at: new Date().toISOString() });
      if (error) fail('set setting', error);
    },
  },

  auth: {
    async createUser(email, name) {
      const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name } });
      if (error) {
        const code = (error as { code?: string }).code;
        if (code === 'email_exists' || code === 'user_already_exists' || /already (been )?registered/i.test(error.message)) return 'exists';
        fail('create user', error);
      }
      return { id: data.user!.id };
    },
    async signInToken(email) {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      if (error || !data.properties?.hashed_token) fail('sign-in token', error);
      return data.properties.hashed_token;
    },
    async user(id) {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data.user) return null;
      return { id: data.user.id, email: data.user.email ?? null, last_sign_in_at: data.user.last_sign_in_at ?? null };
    },
    async users() {
      const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (error) fail('users', error);
      return data.users.map((u): AuthUser => ({ id: u.id, email: u.email ?? null, last_sign_in_at: u.last_sign_in_at ?? null }));
    },
    async deleteUser(id) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) fail('delete user', error);
    },
  },

  dropbox: {
    async refresh(refreshToken, appKey) {
      let res: Response;
      try {
        res = await fetch(DROPBOX_TOKEN, {
          method: 'POST',
          body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: appKey }),
          signal: timeout(),
        });
      } catch (err) {
        return { error: err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network', revoked: false };
      }
      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (res.ok && typeof json.access_token === 'string') return { accessToken: json.access_token, expiresIn: Number(json.expires_in ?? 14400) };
      const error = String(json.error ?? res.status);
      return { error, revoked: res.status === 400 || res.status === 401 || error === 'invalid_grant' };
    },
    async account(accessToken) {
      const res = await fetch(`${DROPBOX_API}/users/get_current_account`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, signal: timeout() });
      if (!res.ok) throw new Error(`Dropbox account: ${res.status}`);
      const json = (await res.json()) as { account_id: string; email?: string; name?: { display_name?: string } };
      return { accountId: json.account_id, name: json.name?.display_name ?? null, email: json.email ?? null };
    },
    async revoke(accessToken) {
      await fetch(`${DROPBOX_API}/auth/token/revoke`, { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, signal: timeout() }).catch(() => undefined);
    },
  },
};

Deno.serve((req) => handle(req, deps, ORIGINS.length ? ORIGINS : DEFAULT_ORIGINS));
