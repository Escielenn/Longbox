/**
 * Vercel Routing Middleware: puts the optional password lock in front of the
 * whole site. Set LONGBOX_PASSWORD in the project's environment variables to
 * turn it on. The logic lives in server/lock.ts so it can be tested.
 */
import { next } from '@vercel/functions';
import { gate } from './server/lock.js';

declare const process: { env: Record<string, string | undefined> };

export const config = {
  // Everything except what the lock screen and the home-screen install need.
  matcher: ['/((?!fonts/|favicon\\.svg|icon-|apple-touch-icon|manifest\\.webmanifest|robots\\.txt).*)'],
};

export default async function middleware(request: Request): Promise<Response> {
  return (await gate(request, { password: process.env.LONGBOX_PASSWORD })) ?? next();
}
