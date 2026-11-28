import { lazy, Suspense } from 'react';

const MoveToSeriesDialog = lazy(() => import('./MoveToSeriesDialog').then((m) => ({ default: m.MoveToSeriesDialog })));

/** The series picker for merging picked issues into one series. */
export function MergeSelected({
  comicIds,
  onClose,
  onMoved,
  merge = true,
}: {
  comicIds: string[] | null;
  onClose: () => void;
  onMoved: () => void;
  merge?: boolean;
}) {
  if (!comicIds?.length) return null;
  return (
    <Suspense fallback={null}>
      <MoveToSeriesDialog merge={merge} comicIds={comicIds} onClose={onClose} onMoved={onMoved} />
    </Suspense>
  );
}
