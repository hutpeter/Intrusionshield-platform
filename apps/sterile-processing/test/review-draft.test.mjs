import assert from "node:assert/strict";
import { test } from "node:test";
import { isReviewDraftStale, releaseBlockReasons, validReviewText } from "../src/review-draft.ts";

const load = { id: "load-a", version: 4 };
const draft = { loadId: load.id, loadVersion: load.version, reviewVersion: 0 };

test("detects an intervening first review and a later review update", () => {
  assert.equal(isReviewDraftStale(draft, load, null), false);
  assert.equal(isReviewDraftStale(draft, load, { version: 1 }), true);

  const heldDraft = { ...draft, reviewVersion: 1 };
  assert.equal(isReviewDraftStale(heldDraft, load, { version: 1 }), false);
  assert.equal(isReviewDraftStale(heldDraft, load, { version: 2 }), true);
});

test("detects a different or updated load without comparing an unloaded record", () => {
  assert.equal(isReviewDraftStale(draft, { ...load, id: "load-b" }, null), true);
  assert.equal(isReviewDraftStale(draft, { ...load, version: 5 }, null), true);
  assert.equal(isReviewDraftStale(draft, null, null), false);
  assert.equal(isReviewDraftStale(null, load, null), false);
});

const passingLoad = {
  outcome: "passed",
  state: "awaiting_review",
  startedBy: "starter",
  finishedBy: "finisher",
};

test("requires an independent reviewer even when the recorded cycle passed", () => {
  assert.deepEqual(releaseBlockReasons(passingLoad, "reviewer"), []);
  for (const actor of ["starter", "finisher"])
    assert.deepEqual(releaseBlockReasons(passingLoad, actor), ["releaseSameOperator"]);
});

test("reports all applicable release blocks together", () => {
  assert.deepEqual(
    releaseBlockReasons({
      ...passingLoad,
      recallBlocked: true,
      returnBlocked: true,
      outcome: "failed",
      state: "failed",
    }, "reviewer"),
    ["releaseRecallBlock", "releaseReturnBlock", "releaseNoPassedCycle", "releaseWrongState"],
  );
});

test("accepts review text at the service limit and rejects blank or control text", () => {
  assert.equal(validReviewText("  Référence  "), true);
  assert.equal(validReviewText("a".repeat(500)), true);
  assert.equal(validReviewText("a".repeat(501)), false);
  assert.equal(validReviewText(" "), false);
  assert.equal(validReviewText("review\treference"), false);
  assert.equal(validReviewText("review\x7freference"), false);
});
