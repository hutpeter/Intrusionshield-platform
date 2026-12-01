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
