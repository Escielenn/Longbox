export interface PageDims {
  width: number;
  height: number;
}

/** A page wider than it is tall is a two-page spread drawn as one image. */
export function isWide(d: PageDims | null | undefined): boolean {
  return !!d && d.width > 0 && d.height > 0 && d.width > d.height * 1.05;
}

/**
 * Group pages into what's on screen at once. In two-page mode the cover
 * stands alone (it's a right-hand page), spreads stand alone, and the rest
 * pair up as facing pages.
 */
export function computeViews(count: number, dims: Array<PageDims | null | undefined>, double: boolean): number[][] {
  if (count <= 0) return [];
  if (!double) return Array.from({ length: count }, (_, i) => [i]);
  const views: number[][] = [[0]];
  let i = 1;
  while (i < count) {
    if (isWide(dims[i]) || i === count - 1 || isWide(dims[i + 1])) {
      views.push([i]);
      i += 1;
    } else {
      views.push([i, i + 1]);
      i += 2;
    }
  }
  return views;
}

export function viewIndexOf(views: number[][], page: number): number {
  const i = views.findIndex((v) => v.includes(page));
  return i < 0 ? 0 : i;
}
