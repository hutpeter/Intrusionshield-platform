import type { SterilizationLoad } from "@intrusionshield/sterile-processing";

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

type ReleaseBlockReason =
  | "releaseRecallBlock"
  | "releaseReturnBlock"
  | "releaseNoPassedCycle"
  | "releaseWrongState"
  | "releaseSameOperator";

export function releaseBlockReasons(
  load: Pick<
    SterilizationLoad,
    "recallBlocked" | "returnBlocked" | "outcome" | "state" | "startedBy" | "finishedBy"
  >,
  actorId: string | undefined,
): ReleaseBlockReason[] {
  const reasons: ReleaseBlockReason[] = [];
  if (load.recallBlocked) reasons.push("releaseRecallBlock");
  if (load.returnBlocked) reasons.push("releaseReturnBlock");
  if (load.outcome !== "passed") reasons.push("releaseNoPassedCycle");
  if (load.state !== "awaiting_review") reasons.push("releaseWrongState");
  if (actorId === load.startedBy || actorId === load.finishedBy)
    reasons.push("releaseSameOperator");
  return reasons;
}

export const REVIEW_TEXT_MAX_LENGTH = 500;

/** Mirrors the required text fields accepted by the review endpoint. */
export function validReviewText(value: string): boolean {
  return (
    value.length <= REVIEW_TEXT_MAX_LENGTH &&
    value.trim().length > 0 &&
    ![...value].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}
