import { afterEach, describe, expect, it, vi } from 'vitest';
import { appleTouchDevice, keepDeviceData, suggestHomeScreen } from './device';

const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

function device(userAgent: string, opts: { touch?: number; standalone?: boolean; storage?: Partial<StorageManager> } = {}) {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: opts.touch ?? 0, standalone: opts.standalone, storage: opts.storage });
  vi.stubGlobal('window', {});
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
}

afterEach(() => vi.unstubAllGlobals());

describe('keeping Longbox on a device', () => {
  it('tells an iPad (which calls itself a Mac) and an iPhone from a Mac', () => {
    device(IPAD, { touch: 5 });
    expect(appleTouchDevice()).toBe(true);
    device(IPAD, { touch: 0 });
    expect(appleTouchDevice()).toBe(false);
    device(IPHONE, { touch: 5 });
    expect(appleTouchDevice()).toBe(true);
  });

  it('suggests the Home Screen only in a Safari tab', () => {
    device(IPHONE, { touch: 5 });
    expect(suggestHomeScreen()).toBe(true);
    device(IPHONE, { touch: 5, standalone: true });
    expect(suggestHomeScreen()).toBe(false);
  });

  it('asks the browser to keep its data, and says when it can’t tell', async () => {
    const persist = vi.fn(async () => true);
    device(IPHONE, { storage: { persisted: async () => false, persist } });
    expect(await keepDeviceData()).toBe(true);
    expect(persist).toHaveBeenCalledOnce();
    device(IPHONE, { storage: { persisted: async () => true, persist } });
    expect(await keepDeviceData()).toBe(true);
    expect(persist).toHaveBeenCalledOnce();
    device(IPHONE);
    expect(await keepDeviceData()).toBeNull();
  });
});
