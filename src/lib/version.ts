/** Longbox's version, as built (from package.json). "dev" in tests. */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

/** "1.5.0-beta.1" as people say it: "1.5 beta 1". */
export function versionLabel(v: string = APP_VERSION): string {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.(\d+))?$/.exec(v);
  if (!m) return v;
  const base = m[3] === '0' ? `${m[1]}.${m[2]}` : `${m[1]}.${m[2]}.${m[3]}`;
  return m[4] ? `${base} ${m[4] === 'rc' ? 'release candidate' : m[4]} ${m[5]}` : base;
}
