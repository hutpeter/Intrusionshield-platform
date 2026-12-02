import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { validAccessReason, accessHistoryDateMatcher, accessHistoryChanges, accessUserOptions, formatAccessHistoryTime, filterAccessUsers, permissionChanges, validAccessHistory, validAccessView } from "../src/access-view.ts";
import { accessText, permissionLabel } from "../src/access-text.ts";
import { sterilePermissions } from "../../../services/sterile-processing/dist/security/access.js";
test("refuses malformed, foreign, duplicate and unknown-permission access views", () => {
  const facilityId = randomUUID(),
    view = {
      facilityId,
      permissions: ["instruments:read"],
      users: [
        {
          actorId: randomUUID(),
          displayName: "Test user",
          version: 1,
          accountActive: true,
          personMapped: true,
          self: false,
          capabilityEnabled: true,
          permissions: ["instruments:read"],
        },
      ],
    };
  assert.equal(validAccessView(view, facilityId), true);
  assert.equal(validAccessView(view, randomUUID()), false);
  assert.equal(validAccessView(null, facilityId), false);
  assert.equal(validAccessView({ ...view, users: [null] }, facilityId), false);
  assert.equal(
    validAccessView(
      { ...view, users: [view.users[0], view.users[0]] },
      facilityId,
    ),
    false,
  );
  assert.equal(
    validAccessView(
      {
        ...view,
        users: [{ ...view.users[0], permissions: ["access:manage"] }],
      },
      facilityId,
    ),
    false,
  );
  assert.equal(
    validAccessView(
      { ...view, users: [{ ...view.users[0], self: "false" }] },
      facilityId,
    ),
    false,
  );
});
test("provides readable permission names and administrator boundaries in all supported languages", () => {
  for (const language of ["en", "es", "fr"]) {
    for (const permission of sterilePermissions) {
      const label = permissionLabel(permission, language);
      assert.ok(label);
      assert.ok(!label.includes("undefined"));
      assert.notEqual(label, permission);
    }
    for (const text of Object.values(accessText[language]))
      assert.equal(typeof text, "string");
    assert.ok(accessText[language].self);
    assert.ok(accessText[language].grantAdmin);
  }
});

test("accepts scoped grant snapshots and removals in newest-first access history", () => {
  const facilityId = randomUUID();
  const event = {
    version: 1,
    recordedAt: "2026-11-29T15:00:00.000Z",
    reason: "Initial enrollment",
    changedBy: randomUUID(),
    grant: { facilityId, capabilityEnabled: true, permissions: ["instruments:read"] },
  };
  const removal = { ...event, version: 2, grant: null };
  assert.equal(validAccessHistory({ events: [removal, event] }, facilityId), true);
  assert.equal(validAccessHistory({ events: [event, removal] }, facilityId), false);
  assert.equal(validAccessHistory({ events: [event] }, randomUUID()), false);
  assert.equal(validAccessHistory({ events: [{ ...event, grant: undefined }] }, facilityId), false);
});

test("finds facility users by accent-insensitive name or account ID", () => {
  const users = [
    { displayName: "José Tremblay", actorId: randomUUID() },
    { displayName: "Joseph Tremblay", actorId: randomUUID() },
  ];
  assert.deepEqual(filterAccessUsers(users, "  JOSE TRE  "), [users[0]]);
  assert.deepEqual(filterAccessUsers(users, users[1].actorId.toUpperCase()), [users[1]]);
  assert.deepEqual(filterAccessUsers(users, "   "), users);
  assert.deepEqual(filterAccessUsers(users, "missing"), []);
});

test("combines facility access status with name search", () => {
  const enabled = { displayName: "Test operator", actorId: randomUUID(), capabilityEnabled: true };
  const disabled = { ...enabled, actorId: randomUUID(), capabilityEnabled: false };
  const users = [enabled, disabled];
  assert.deepEqual(filterAccessUsers(users, "operator", "enabled"), [enabled]);
  assert.deepEqual(filterAccessUsers(users, "operator", "disabled"), [disabled]);
  assert.deepEqual(filterAccessUsers(users, disabled.actorId, "enabled"), []);
});

test("compares recorded permissions across enrollment, edits and removal", () => {
  const first = ["instruments:read", "reports:read"];
  const second = ["processing:inspect", "instruments:read"];
  assert.deepEqual(permissionChanges([], first), { added: first, removed: [] });
  assert.deepEqual(permissionChanges(first, second), {
    added: ["processing:inspect"],
    removed: ["reports:read"],
  });
  assert.deepEqual(permissionChanges(second, []), { added: [], removed: second });
  assert.deepEqual(permissionChanges(first, [...first].reverse()), {
    added: [],
    removed: [],
  });
});

test("sorts access options and distinguishes matching names by account ID", () => {
  const users = [
    { actorId: "z", displayName: "Zoé" },
    { actorId: "b", displayName: "Émile" },
    { actorId: "a", displayName: "Emile" },
  ];
  assert.deepEqual(accessUserOptions(users, "fr"), [
    { actorId: "a", label: "Emile · a" },
    { actorId: "b", label: "Émile · b" },
    { actorId: "z", label: "Zoé" },
  ]);
  assert.deepEqual(users.map(({ actorId }) => actorId), ["z", "b", "a"]);
});

test("formats audit timestamps using the facility offset and preserves raw fallback", () => {
  const recordedAt = "2026-11-29T01:20:30.000Z";
  const local = formatAccessHistoryTime(recordedAt, "en", "America/Lima");
  assert.match(local, /Nov 28/);
  assert.match(local, /8:20:30 PM GMT-5/);
  assert.match(formatAccessHistoryTime(recordedAt, "en"), /Nov 29/);
  assert.equal(formatAccessHistoryTime(recordedAt, "en", "Invalid/Zone"), recordedAt);
  assert.equal(formatAccessHistoryTime("unknown", "en"), "unknown");
});

test("filters exact recorded permissions together with name and access status", () => {
  const enabled = {
    actorId: randomUUID(),
    displayName: "Test user",
    capabilityEnabled: true,
    permissions: ["access:manage"],
  };
  const disabled = { ...enabled, actorId: randomUUID(), capabilityEnabled: false };
  const reader = { ...enabled, actorId: randomUUID(), permissions: ["reports:read"] };
  const users = [enabled, disabled, reader];
  assert.deepEqual(filterAccessUsers(users, "test", "enabled", "access:manage"), [enabled]);
  assert.deepEqual(filterAccessUsers(users, "", "disabled", "access:manage"), [disabled]);
  assert.deepEqual(filterAccessUsers(users, "", "all", "access"), []);
});

test("compares each history entry with its predecessor before filtering", () => {
  const events = [
    { version: 5, grant: null },
    { version: 3, grant: { permissions: ["reports:read", "access:manage"] } },
    { version: 1, grant: { permissions: ["reports:read"] } },
  ];
  assert.deepEqual(accessHistoryChanges(events).map(({ event, changes }) => ({
    version: event.version, ...changes,
  })), [
    { version: 5, added: [], removed: ["reports:read", "access:manage"] },
    { version: 3, added: ["access:manage"], removed: [] },
    { version: 1, added: ["reports:read"], removed: [] },
  ]);
});

test("identifies facility access toggles separately from enrollment and removal", () => {
  const enabled = { capabilityEnabled: true, permissions: ["reports:read"] };
  const disabled = { ...enabled, capabilityEnabled: false };
  const grants = [enabled, null, enabled, disabled, enabled, enabled];
  const events = grants.map((grant, index) => ({ version: grants.length - index, grant }));
  assert.deepEqual(accessHistoryChanges(events).map(({ accessChange }) => accessChange), [
    "enrolled", "removed", "enabled", "disabled", null, "enrolled",
  ]);
});

test("matches the facility calendar day across UTC midnight and daylight saving", () => {
  const matches = accessHistoryDateMatcher("2026-11-01", "2026-11-01", "America/New_York");
  assert.equal(matches("2026-11-01T03:59:59Z"), false);
  assert.equal(matches("2026-11-01T04:00:00Z"), true);
  assert.equal(matches("2026-11-02T04:59:59Z"), true);
  assert.equal(matches("2026-11-02T05:00:00Z"), false);
  assert.equal(matches("unknown"), false);
  assert.equal(accessHistoryDateMatcher("2026-11-01", "2026-11-01", "Invalid/Zone")("2026-11-01T00:00:00Z"), true);
});

test("matches inclusive and open-ended history date ranges", () => {
  const matches = accessHistoryDateMatcher("2026-11-01", "2026-11-03");
  assert.equal(matches("2026-11-01T00:00:00Z"), true);
  assert.equal(matches("2026-11-03T23:59:59Z"), true);
  assert.equal(matches("2026-11-04T00:00:00Z"), false);
  assert.equal(accessHistoryDateMatcher("", "2026-11-03")("2026-10-01T00:00:00Z"), true);
  assert.equal(accessHistoryDateMatcher("2026-11-01", "")("2026-12-01T00:00:00Z"), true);
});

test("validates access reasons using the same limits as the save endpoint", () => {
  assert.equal(validAccessReason("  Révision de l’accès  "), true);
  assert.equal(validAccessReason("a".repeat(400)), true);
  assert.equal(validAccessReason("a".repeat(401)), false);
  assert.equal(validAccessReason("   "), false);
  assert.equal(validAccessReason("review\tpermissions"), false);
  assert.equal(validAccessReason("review\x7fpermissions"), false);
});
