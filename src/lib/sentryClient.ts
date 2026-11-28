/**
 * The few parts of Sentry that crash reports use, in their own small file so
 * crashReport.ts can load them on demand without pulling in the rest of the
 * SDK (session replay, tracing, feedback).
 */
export { captureException, dedupeIntegration, init, linkedErrorsIntegration, withScope } from '@sentry/browser';
