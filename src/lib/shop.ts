/**
 * Where to buy an issue you're missing, or the collected edition (trade
 * paperback) that reprints it. Midtown Comics has no public API, so these are
 * searches on its site, worded the way it lists things ("Batman #12",
 * "Batman TP").
 */
const MIDTOWN_SEARCH = 'https://www.midtowncomics.com/search?q=';

/** Series names carry a volume year in parentheses in some libraries; a shop search does better without it. */
function plainName(series: string): string {
  return series.replace(/\s*\((?:19|20)\d\d\)\s*$/, '').trim();
}

export function shopIssueUrl(series: string, number: string | null): string {
  const q = number ? `${plainName(series)} #${number}` : plainName(series);
  return MIDTOWN_SEARCH + encodeURIComponent(q);
}

export function shopCollectedUrl(series: string): string {
  return MIDTOWN_SEARCH + encodeURIComponent(`${plainName(series)} TP`);
}

export const SHOP_NAME = 'Midtown Comics';
