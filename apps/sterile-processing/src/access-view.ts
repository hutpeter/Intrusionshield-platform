export interface AccessUser {
  actorId: string;
  displayName: string;
  version: number;
  accountActive: boolean;
  personMapped: boolean;
  self: boolean;
  capabilityEnabled: boolean;
  permissions: string[];
}
export interface AccessView {
  facilityId: string;
  users: AccessUser[];
  permissions: string[];
}
/** Refuse malformed/cross-facility responses before showing a permission editor. */
export function validAccessView(
  value: unknown,
  facilityId: string | undefined,
): value is AccessView {
  if (!value || typeof value !== "object") return false;
  const v = value as AccessView;
  if (
    v.facilityId !== facilityId ||
    !Array.isArray(v.permissions) ||
    v.permissions.length > 100 ||
    v.permissions.some(
      (p) => typeof p !== "string" || !/^[-a-z]+:[a-z]+$/.test(p),
    ) ||
    new Set(v.permissions).size !== v.permissions.length ||
    !Array.isArray(v.users) ||
    v.users.length > 100
  )
    return false;
  return (
    new Set(v.users.map((u) => u?.actorId)).size === v.users.length &&
    v.users.every(
      (u) =>
        u &&
        typeof u.actorId === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
          u.actorId,
        ) &&
        typeof u.displayName === "string" &&
        u.displayName.length <= 200 &&
        Number.isSafeInteger(u.version) &&
        u.version >= 1 &&
        ["accountActive", "personMapped", "self", "capabilityEnabled"].every(
          (k) => typeof u[k as keyof AccessUser] === "boolean",
        ) &&
        Array.isArray(u.permissions) &&
        u.permissions.every((p) => v.permissions.includes(p)) &&
        new Set(u.permissions).size === u.permissions.length,
    )
  );
}

export interface AccessHistoryEvent {
  version: number;
  recordedAt: string;
  reason: string;
  changedBy: string;
  grant: {
    facilityId: string;
    capabilityEnabled: boolean;
    permissions: string[];
  } | null;
}

export function validAccessHistory(
  value: unknown,
  facilityId: string | undefined,
): value is { events: AccessHistoryEvent[] } {
  if (!facilityId || !value || typeof value !== "object" || !("events" in value))
    return false;
  const { events } = value as { events: AccessHistoryEvent[] };
  return (
    Array.isArray(events) &&
    events.length <= 1000 &&
    events.every(
      (event, index) =>
        event &&
        Number.isSafeInteger(event.version) &&
        event.version > 0 &&
        (index === 0 || events[index - 1].version > event.version) &&
        typeof event.recordedAt === "string" &&
        typeof event.reason === "string" &&
        typeof event.changedBy === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
          event.changedBy,
        ) &&
        (event.grant === null ||
          (event.grant?.facilityId === facilityId &&
            typeof event.grant.capabilityEnabled === "boolean" &&
            Array.isArray(event.grant.permissions) &&
            event.grant.permissions.length <= 100 &&
            event.grant.permissions.every(
              (permission) =>
                typeof permission === "string" && /^[-a-z]+:[a-z]+$/.test(permission),
            ))),
    )
  );
}

export type FacilityAccessFilter = "all" | "enabled" | "disabled";

export function normalizeAccessSearch(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function filterAccessUsers(
  users: AccessUser[],
  query: string,
  status: FacilityAccessFilter = "all",
  permission = "",
): AccessUser[] {
  const search = normalizeAccessSearch(query.trim());
  return users.filter(
    (user) =>
      (!permission || user.permissions.includes(permission)) &&
      (status === "all" || user.capabilityEnabled === (status === "enabled")) &&
      (normalizeAccessSearch(user.displayName).includes(search) || user.actorId.includes(search)),
  );
}

export function permissionChanges(previous: string[], current: string[]) {
  return {
    added: current.filter((permission) => !previous.includes(permission)),
    removed: previous.filter((permission) => !current.includes(permission)),
  };
}

export function accessUserOptions(users: AccessUser[], language: string) {
  const names = new Intl.Collator(language, { sensitivity: "base" });
  const sorted = [...users].sort(
    (left, right) =>
      names.compare(left.displayName, right.displayName) ||
      left.actorId.localeCompare(right.actorId),
  );
  return sorted.map(({ actorId, displayName }, index) => {
    const duplicateName = [sorted[index - 1], sorted[index + 1]].some(
      (neighbor) => neighbor && names.compare(neighbor.displayName, displayName) === 0,
    );
    return { actorId, label: duplicateName ? `${displayName} · ${actorId}` : displayName };
  });
}

export function formatAccessHistoryTime(
  recordedAt: string,
  language: string,
  timeZone = "UTC",
): string {
  try {
    return new Intl.DateTimeFormat(language, {
      timeZone,
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "shortOffset",
    }).format(new Date(recordedAt));
  } catch {
    return recordedAt;
  }
}

export function accessHistoryChanges(events: AccessHistoryEvent[]) {
  return events.map((event, index) => {
    const previous = events[index + 1]?.grant;
    const current = event.grant;
    let accessChange: "enrolled" | "removed" | "enabled" | "disabled" | null = null;
    if (!previous && current) accessChange = "enrolled";
    else if (previous && !current) accessChange = "removed";
    else if (previous && current && previous.capabilityEnabled !== current.capabilityEnabled)
      accessChange = current.capabilityEnabled ? "enabled" : "disabled";
    return {
      event,
      accessChange,
      changes: permissionChanges(
        previous?.permissions ?? [],
        current?.permissions ?? [],
      ),
    };
  });
}

export function accessHistoryDateMatcher(
  start: string,
  end: string,
  timeZone = "UTC",
) {
  const dateOptions = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  } as const;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", { ...dateOptions, timeZone });
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", { ...dateOptions, timeZone: "UTC" });
  }
  return (recordedAt: string) => {
    const timestamp = Date.parse(recordedAt);
    if (!Number.isFinite(timestamp)) return false;
    const parts = formatter.formatToParts(timestamp);
    const year = parts.find(({ type }) => type === "year")?.value;
    const month = parts.find(({ type }) => type === "month")?.value;
    const day = parts.find(({ type }) => type === "day")?.value;
    const date = `${year?.padStart(4, "0")}-${month}-${day}`;
    return (!start || date >= start) && (!end || date <= end);
  };
}

export const ACCESS_REASON_MAX_LENGTH = 400;

/** Mirrors the access administration endpoint's required reason validation. */
export function validAccessReason(value: string): boolean {
  return (
    value.length <= ACCESS_REASON_MAX_LENGTH &&
    value.trim().length > 0 &&
    ![...value].some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}
