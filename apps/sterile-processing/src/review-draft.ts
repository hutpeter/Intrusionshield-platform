export function isReviewDraftStale(
  draft: { loadId: string; loadVersion: number; reviewVersion: number } | null,
  load: { id: string; version: number } | null,
  review: { version: number } | null,
): boolean {
  return !!(
    draft && load &&
    (draft.loadId !== load.id ||
      draft.loadVersion !== load.version ||
      draft.reviewVersion !== (review?.version ?? 0))
  );
}
