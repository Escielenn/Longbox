/**
 * Vercel Routing Middleware: puts the optional password lock in front of the
 * whole site. Set LONGBOX_PASSWORD in the project's environment variables to
 * turn it on, and LONGBOX_LOCK_SECRET (a long random value) to sign sign-ins
 * with a key of its own. Changing LONGBOX_LOCK_EPOCH (any value) signs every
 * device out without changing the password. The logic lives in server/lock.ts so it can be tested.
 */
import { next } from '@vercel/functions';
import { gate } from './server/lock.js';

declare const process: { env: Record<string, string | undefined> };

export const config = {
  // Everything except the public files listed in server/lock.ts: code, the
  // service worker, fonts and icons. Pages and the API go through the lock.
  matcher: ['/((?!assets/|fonts/|sw\\.js|sw-upgrade\\.js|workbox-|registerSW\\.js|favicon\\.svg|icon-|apple-touch-icon|manifest\\.webmanifest|robots\\.txt).*)'],
};

export default async function middleware(request: Request): Promise<Response> {
  return (await gate(request, { password: process.env.LONGBOX_PASSWORD, secret: process.env.LONGBOX_LOCK_SECRET, epoch: process.env.LONGBOX_LOCK_EPOCH })) ?? next();
}
