import {
  filterAccessUsers,
  ACCESS_REASON_MAX_LENGTH,
  validAccessReason,
  accessHistoryDateMatcher,
  normalizeAccessSearch,
  formatAccessHistoryTime,
  permissionChanges,
  accessHistoryChanges,
  accessUserOptions,
  validAccessHistory,
  validAccessView,
  type AccessHistoryEvent,
  type AccessView,
  type FacilityAccessFilter,
} from "./access-view";
import { useEffect, useId, useRef, useState } from "react";
import { call, ApiError, type Session } from "./api";
import { accessText, permissionLabel, sortedPermissions } from "./access-text";
export function AccessWorkspace({
  session,
  language,
  onExpired,
  onDirty,
  onBusy,
}: {
  session: Session;
  language: "en" | "es" | "fr";
  onExpired: () => void;
  onDirty: (v: boolean) => void;
  onBusy: (v: boolean) => void;
}) {
  const t = accessText[language],
    [view, setView] = useState<AccessView | null>(null),
    [selected, setSelected] = useState(""),
    [historyPermission, setHistoryPermission] = useState(""),
    [historyDirection, setHistoryDirection] = useState("any"),
    [historyAccess, setHistoryAccess] = useState(""),
    [historyActor, setHistoryActor] = useState(""),
    [historyReason, setHistoryReason] = useState(""),
    [historyStart, setHistoryStart] = useState(""),
    [historyEnd, setHistoryEnd] = useState(""),
    [historyOldestFirst, setHistoryOldestFirst] = useState(false),
    [search, setSearch] = useState(""),
    [accessFilter, setAccessFilter] = useState<FacilityAccessFilter>("all"),
    [permissionFilter, setPermissionFilter] = useState(""),
    [nonce, setNonce] = useState(0),
    [historyAttempt, setHistoryAttempt] = useState(0),
    [editing, setEditing] = useState(false),
    [permissions, setPermissions] = useState<string[]>([]),
    [permissionSearch, setPermissionSearch] = useState(""),
    [selectedPermissionsOnly, setSelectedPermissionsOnly] = useState(false),
    [enabled, setEnabled] = useState(false),
    [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [history, setHistory] = useState<{
      actorId: string;
      facilityId: string | undefined;
      revision: number;
      attempt: number;
      events: AccessHistoryEvent[] | null;
    } | null>(null),
    [error, setError] = useState(false),
    [saveBlocked, setSaveBlocked] = useState<"saveConflict" | "saveUnavailable" | "saveUnconfirmed" | null>(null),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState<{
      actorId: string;
      facilityId: string | undefined;
      version: number;
    } | null>(null);
  const [jumpToSavedEntry, setJumpToSavedEntry] = useState(false);
  const reasonErrorId = useId();
  const reasonCountId = useId();
  const reasonValid = validAccessReason(reason);
  const showReasonError = reason.length > 0 && !reasonValid;
  const permissionSearchInput = useRef<HTMLInputElement>(null);
  const historyDetails = useRef<HTMLDetailsElement>(null);
  const savedHistoryEntry = useRef<HTMLLIElement>(null);
  const pending = useRef<AbortController | null>(null);
  const visibleUsers = filterAccessUsers(
    view?.users ?? [],
    search,
    accessFilter,
    permissionFilter,
  );
  const filtersActive = !!search.trim() || accessFilter !== "all" || !!permissionFilter;
  const user = visibleUsers.find((u) => u.actorId === selected);
  useEffect(() => {
    onDirty(editing);
    return () => onDirty(false);
  }, [editing, onDirty]);
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const c = new AbortController();
    setView(null);
    setError(false);
    void call<AccessView>("/api/v1/sterile/access/users", c.signal)
      .then((v) => {
        if (!validAccessView(v, session.facilityId))
          throw new Error("Invalid response");
        if (!c.signal.aborted) setView(v);
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          if (e instanceof ApiError && e.status === 401) onExpired();
          else setError(true);
        }
      });
    return () => c.abort();
  }, [session.facilityId, nonce, onExpired]);
  useEffect(() => {
    setHistory(null);
    if (!selected) return;
    const scope = {
      actorId: selected,
      facilityId: session.facilityId,
      revision: nonce,
      attempt: historyAttempt,
    };
    const c = new AbortController();
    void call<unknown>(
      "/api/v1/sterile/access/users/" +
        encodeURIComponent(selected) +
        "/history",
      c.signal,
    )
      .then((v) => {
        if (!validAccessHistory(v, session.facilityId))
          throw new Error("Invalid response");
        if (!c.signal.aborted)
          setHistory({ ...scope, events: v.events });
      })
      .catch((e) => {
        if (!c.signal.aborted) {
          if (e instanceof ApiError && e.status === 401) onExpired();
          else setHistory({ ...scope, events: null });
        }
      });
    return () => c.abort();
  }, [selected, session.facilityId, nonce, historyAttempt, onExpired]);
  const historyEvents =
    history?.actorId === selected &&
    history.facilityId === session.facilityId &&
    history.revision === nonce &&
    history.attempt === historyAttempt
      ? history.events
      : undefined;
  const savedVersion =
    saved?.actorId === selected && saved.facilityId === session.facilityId
      ? saved.version
      : undefined;
  const hasSavedEntry = historyEvents?.some((event) => event.version === savedVersion);
  useEffect(() => {
    if (!jumpToSavedEntry) return;
    setJumpToSavedEntry(false);
    const details = historyDetails.current;
    const entry = savedHistoryEntry.current;
    if (details && entry) {
      details.open = true;
      entry.focus({ preventScroll: true });
      entry.scrollIntoView({ block: "nearest" });
    }
  }, [jumpToSavedEntry]);
  const historyChanges = accessHistoryChanges(historyEvents ?? []);
  const changedPermissions = new Set(
    historyChanges.flatMap(({ changes }) => [...changes.added, ...changes.removed]),
  );
  if (historyPermission) changedPermissions.add(historyPermission);
  const actorNames = new Map(view?.users.map(({ actorId, displayName }) => [actorId, displayName]));
  const historyActors = [...new Set(historyEvents?.map(({ changedBy }) => changedBy))]
    .map((actorId) => {
      const name = actorNames.get(actorId);
      return { actorId, label: name && name !== actorId ? `${name} · ${actorId}` : actorId };
    })
    .sort((left, right) => left.label.localeCompare(right.label, language));
  const reasonSearch = normalizeAccessSearch(historyReason.trim());
  const historyFiltersActive = !!(
    historyPermission || historyAccess || historyActor || reasonSearch || historyStart || historyEnd
  );
  const invalidHistoryRange = !!(historyStart && historyEnd && historyStart > historyEnd);
  const matchesHistoryDate = historyStart || historyEnd
    ? accessHistoryDateMatcher(historyStart, historyEnd, session.timeZone)
    : null;
  const matchingHistory = historyChanges.filter(
    ({ event, changes, accessChange }) =>
      !invalidHistoryRange &&
      (!matchesHistoryDate || matchesHistoryDate(event.recordedAt)) &&
      (!reasonSearch || normalizeAccessSearch(event.reason).includes(reasonSearch)) &&
      (!historyActor || event.changedBy === historyActor) &&
      (!historyAccess || accessChange === historyAccess) &&
      (!historyPermission ||
        (historyDirection !== "removed" && changes.added.includes(historyPermission)) ||
        (historyDirection !== "added" && changes.removed.includes(historyPermission))),
  );
  const orderedHistory = historyOldestFirst ? [...matchingHistory].reverse() : matchingHistory;
  const permissionQuery = normalizeAccessSearch(permissionSearch.trim());
  const visiblePermissions = sortedPermissions(view?.permissions ?? [], language).filter(
    (permission) =>
      (!selectedPermissionsOnly || permissions.includes(permission)) &&
      (normalizeAccessSearch(permissionLabel(permission, language)).includes(permissionQuery) ||
        permission.includes(permissionQuery)),
  );
  const shownSelectedPermissions = visiblePermissions.filter((permission) =>
    permissions.includes(permission),
  ).length;
  const { added, removed } = permissionChanges(user?.permissions ?? [], permissions);
  const changed =
    !!user &&
    (enabled !== user.capabilityEnabled || !!added.length || !!removed.length);
  const clearHistoryFilters = () => {
    setHistoryPermission("");
    setHistoryDirection("any");
    setHistoryAccess("");
    setHistoryActor("");
    setHistoryReason("");
    setHistoryStart("");
    setHistoryEnd("");
  };
  const updateFilters = (
    query: string,
    status: FacilityAccessFilter,
    permission: string,
  ) => {
    setSearch(query);
    setAccessFilter(status);
    setPermissionFilter(permission);
    if (user && !filterAccessUsers([user], query, status, permission).length) {
      setSelected("");
      clearHistoryFilters();
      setSaved(null);
    }
  };
  return (
    <section>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{session.facilityName}</p>
          <h1>{t.title}</h1>
          <p>{t.help}</p>
        </div>
        <button
          disabled={busy || editing}
          onClick={() => setNonce((n) => n + 1)}
        >
          {t.reload}
        </button>
      </div>
      {!view && !error && <p role="status">{t.usersLoading}</p>}
      {error && (
        <p role="alert" className="alert">
          {view ? t.error : t.usersLoadError}
        </p>
      )}
      {savedVersion !== undefined && (
        <div>
          <p role="status" className="success">
            {t.saved.replace("{version}", String(savedVersion))}
          </p>
          {user && hasSavedEntry && (
            <button
              type="button"
              onClick={() => {
                clearHistoryFilters();
                setJumpToSavedEntry(true);
              }}
            >
              {t.viewSavedEntry}
            </button>
          )}
        </div>
      )}
      <label>
        {t.searchUsers}
        <input
          type="search"
          value={search}
          disabled={!view || busy || editing}
          onChange={(event) => updateFilters(event.target.value, accessFilter, permissionFilter)}
        />
      </label>
      <label>
        {t.accessFilter}
        <select
          value={accessFilter}
          disabled={!view || busy || editing}
          onChange={(event) =>
            updateFilters(search, event.target.value as FacilityAccessFilter, permissionFilter)
          }
        >
          <option value="all">{t.allAccessStatuses}</option>
          <option value="enabled">{t.enabled}</option>
          <option value="disabled">{t.disabled}</option>
        </select>
      </label>
      <label>
        {t.permissionFilter}
        <select
          value={permissionFilter}
          disabled={!view || busy || editing}
          onChange={(event) => updateFilters(search, accessFilter, event.target.value)}
        >
          <option value="">{t.allPermissions}</option>
          {sortedPermissions(view?.permissions ?? [], language).map((permission) => (
            <option key={permission} value={permission}>
              {permissionLabel(permission, language)}
            </option>
          ))}
        </select>
      </label>
      {(search || accessFilter !== "all" || permissionFilter) && (
        <button
          type="button"
          disabled={!view || busy || editing}
          onClick={() => updateFilters("", "all", "")}
        >
          {t.clearFilters}
        </button>
      )}
      <label>
        {t.user}
        <select
          disabled={busy || editing || !visibleUsers.length}
          value={user?.actorId ?? ""}
          onChange={(e) => {
            setSelected(e.target.value);
            clearHistoryFilters();
            setSaved(null);
            setError(false);
          }}
        >
          <option value="">{t.choose}</option>
          {accessUserOptions(visibleUsers, language).map(({ actorId, label }) => (
            <option key={actorId} value={actorId}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {view && !view.users.length && <p>{t.noUsers}</p>}
      {!!view?.users.length && filtersActive && (
        <p role="status">
          {visibleUsers.length
            ? t.matchingUsers
                .replace("{matched}", visibleUsers.length.toLocaleString(language))
                .replace("{total}", view.users.length.toLocaleString(language))
            : t.noMatchingUsers}
        </p>
      )}
      {user && (
        <article className="panel">
          <h2>{user.displayName}</h2>
          <p>{t.accountId}: <code>{user.actorId}</code></p>
          <p>
            {t.version}: {user.version}
          </p>
          {user.self && <p>{t.self}</p>}
          {(!user.accountActive || !user.personMapped) && <p>{t.inactive}</p>}
          {!editing ? (
            <>
              <p>{user.capabilityEnabled ? t.enabled : t.disabled}</p>
              {user.permissions.length ? (
                <ul>
                  {sortedPermissions(user.permissions, language).map((p) => (
                    <li key={p}>{permissionLabel(p, language)}</li>
                  ))}
                </ul>
              ) : (
                <p>{t.noRecordedPermissions}</p>
              )}
              <button
                disabled={
                  busy || user.self || !user.accountActive || !user.personMapped
                }
                onClick={() => {
                  setPermissions([...user.permissions]);
                  setPermissionSearch("");
                  setSelectedPermissionsOnly(false);
                  setEnabled(user.capabilityEnabled);
                  setReason("");
                  setConfirmed(false);
                  setSaved(null);
                  setEditing(true);
                }}
              >
                {t.title}
              </button>
            </>
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (saveBlocked || !changed || !confirmed || !reasonValid || pending.current)
                  return;
                const c = new AbortController();
                pending.current = c;
                setBusy(true);
                setError(false);
                try {
                  const result = await call<{ saved: boolean; version: number }>(
                    "/api/v1/sterile/access/users/" +
                      encodeURIComponent(user.actorId),
                    c.signal,
                    {
                      expectedVersion: user.version,
                      capabilityEnabled: enabled,
                      permissions,
                      reason,
                      confirmed: true,
                    },
                    session.csrf,
                  );
                  if (!c.signal.aborted) {
                    if (result?.saved !== true ||
                        !Number.isSafeInteger(result.version) ||
                        result.version <= user.version) {
                      setSaveBlocked("saveUnconfirmed");
                      return;
                    }
                    setEditing(false);
                    if (accessFilter !== "all" && enabled !== user.capabilityEnabled)
                      setAccessFilter("all");
                    if (permissionFilter && !permissions.includes(permissionFilter))
                      setPermissionFilter("");
                    setSaved({
                      actorId: user.actorId,
                      facilityId: session.facilityId,
                      version: result.version,
                    });
                    setNonce((n) => n + 1);
                  }
                } catch (e) {
                  if (!c.signal.aborted) {
                    if (e instanceof ApiError && e.status === 401) onExpired();
                    else if (e instanceof ApiError && e.status === 409 && e.code === "CONFLICT")
                      setSaveBlocked("saveConflict");
                    else if (
                      e instanceof ApiError &&
                      ((e.status === 409 && e.code === "ACCOUNT_UNAVAILABLE") ||
                        (e.status === 404 && e.code === "NOT_FOUND"))
                    )
                      setSaveBlocked("saveUnavailable");
                    else if (!(e instanceof ApiError) || e.status === 408 || e.status >= 500)
                      setSaveBlocked("saveUnconfirmed");
                    else setError(true);
                  }
                } finally {
                  pending.current = null;
                  if (!c.signal.aborted) setBusy(false);
                }
              }}
            >
              <label>
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={busy || !!saveBlocked}
                  onChange={(e) => {
                    setEnabled(e.target.checked);
                    setConfirmed(false);
                  }}
                />
                {t.enabled}
              </label>
              <label>
                {t.searchEditorPermissions}
                <input
                  type="search"
                  ref={permissionSearchInput}
                  value={permissionSearch}
                  onChange={(event) => setPermissionSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault();
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={selectedPermissionsOnly}
                  onChange={(event) => setSelectedPermissionsOnly(event.target.checked)}
                />
                {t.selectedPermissionsOnly}
              </label>
              {(permissionSearch || selectedPermissionsOnly) && (
                <button
                  type="button"
                  onClick={() => {
                    setPermissionSearch("");
                    setSelectedPermissionsOnly(false);
                    permissionSearchInput.current?.focus();
                  }}
                >
                  {t.clearPermissionFilters}
                </button>
              )}
              <p role="status">
                {(permissionQuery || selectedPermissionsOnly) && (
                  <>
                    {visiblePermissions.length > 0
                      ? t.shownPermissions
                          .replace("{shown}", visiblePermissions.length.toLocaleString(language))
                          .replace("{total}", (view?.permissions.length ?? 0).toLocaleString(language))
                      : selectedPermissionsOnly
                        ? t.noMatchingSelectedPermissions
                        : t.noMatchingPermissions}{" "}
                    {t.shownSelectedPermissions
                      .replace("{shown}", shownSelectedPermissions.toLocaleString(language))
                      .replace("{total}", permissions.length.toLocaleString(language))}
                  </>
                )}
              </p>
              <fieldset disabled={busy || !!saveBlocked}>
                <legend>{t.title}</legend>
                {visiblePermissions.map(
                  (p) => (
                    <label key={p}>
                      <input
                        type="checkbox"
                        checked={permissions.includes(p)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setPermissions((old) =>
                            checked ? [...old, p] : old.filter((x) => x !== p),
                          );
                          setConfirmed(false);
                        }}
                      />
                      {permissionLabel(p, language)}
                    </label>
                  ),
                )}
              </fieldset>
              {permissions.includes("access:manage") && (
                <p className="alert">{t.grantAdmin}</p>
              )}
              {enabled !== user.capabilityEnabled && (
                <p>
                  {enabled ? t.enableOnSave : t.disableOnSave}
                </p>
              )}
              <p>
                {t.add}:{" "}
                {added.length
                  ? sortedPermissions(added, language)
                      .map((p) => permissionLabel(p, language))
                      .join("; ")
                  : t.none}
              </p>
              <p>
                {t.remove}:{" "}
                {removed.length
                  ? sortedPermissions(removed, language)
                      .map((p) => permissionLabel(p, language))
                      .join("; ")
                  : t.none}
              </p>
              {changed && !saveBlocked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setPermissions([...user.permissions]);
                    setEnabled(user.capabilityEnabled);
                    setConfirmed(false);
                  }}
                >
                  {t.restoreCurrentAccess}
                </button>
              )}
              <label>
                {t.reason}
                <input
                  value={reason}
                  maxLength={ACCESS_REASON_MAX_LENGTH}
                  aria-invalid={showReasonError}
                  aria-describedby={showReasonError ? reasonCountId + " " + reasonErrorId : reasonCountId}
                  required
                  disabled={busy}
                  readOnly={!!saveBlocked}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setConfirmed(false);
                  }}
                />
              </label>
              <p id={reasonCountId}>
                {t.reasonCharacterCount
                  .replace("{used}", reason.length.toLocaleString(language))
                  .replace("{limit}", ACCESS_REASON_MAX_LENGTH.toLocaleString(language))}
              </p>
              {showReasonError && (
                <p id={reasonErrorId} role="alert" className="alert">
                  {t.invalidAccessReason}
                </p>
              )}
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy || !!saveBlocked}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {t.confirm}
              </label>
              <p role="status">{busy ? t.saveInProgress : ""}</p>
              {saveBlocked && (
                <p role="alert" className="alert">
                  {t[saveBlocked]}
                </p>
              )}
              <div className="form-actions">
                <button
                  className="primary"
                  disabled={busy || !!saveBlocked || !changed || !reasonValid || !confirmed}
                >
                  {busy ? t.saving : t.save}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setError(false);
                    if (saveBlocked) {
                      setSaveBlocked(null);
                      setView(null);
                      setNonce((n) => n + 1);
                    }
                  }}
                >
                  {saveBlocked ? t.discardAndReload : t.cancel}
                </button>
              </div>
            </form>
          )}
          <details ref={historyDetails}>
            <summary>{t.history}</summary>
            {historyEvents === undefined && <p role="status">{t.historyLoading}</p>}
            {historyEvents === null && (
              <div>
                <p role="alert">{t.historyError}</p>
                <button
                  type="button"
                  onClick={() => setHistoryAttempt((attempt) => attempt + 1)}
                >
                  {t.retryHistory}
                </button>
              </div>
            )}
            {historyEvents?.length === 0 && <p role="status">{t.historyEmpty}</p>}
            {changedPermissions.size > 0 && (
              <label>
                {t.historyPermissionFilter}
                <select
                  value={historyPermission}
                  onChange={(event) => {
                    setHistoryPermission(event.target.value);
                    if (!event.target.value) setHistoryDirection("any");
                  }}
                >
                  <option value="">{t.allPermissions}</option>
                  {sortedPermissions([...changedPermissions], language).map((permission) => (
                    <option key={permission} value={permission}>
                      {permissionLabel(permission, language)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {historyPermission && changedPermissions.size > 0 && (
              <label>
                {t.historyDirection}
                <select
                  value={historyDirection}
                  onChange={(event) => setHistoryDirection(event.target.value)}
                >
                  <option value="any">{t.historyEitherDirection}</option>
                  <option value="added">{t.add}</option>
                  <option value="removed">{t.remove}</option>
                </select>
              </label>
            )}
            {!!historyEvents?.length && (
              <label>
                {t.historyAccessFilter}
                <select
                  value={historyAccess}
                  onChange={(event) => setHistoryAccess(event.target.value)}
                >
                  <option value="">{t.historyAnyAccessChange}</option>
                  <option value="enrolled">{t.enrollmentCreated}</option>
                  <option value="removed">{t.enrollmentRemoved}</option>
                  <option value="enabled">{t.enabled}</option>
                  <option value="disabled">{t.disabled}</option>
                </select>
              </label>
            )}
            {historyActors.length > 0 && (
              <label>
                {t.changedBy}
                <select
                  value={historyActor}
                  onChange={(event) => setHistoryActor(event.target.value)}
                >
                  <option value="">{t.historyAnyActor}</option>
                  {historyActors.map(({ actorId, label }) => (
                    <option key={actorId} value={actorId}>{label}</option>
                  ))}
                </select>
              </label>
            )}
            {!!historyEvents?.length && (
              <>
                <label>
                  {t.historyReasonSearch}
                  <input
                    type="search"
                    value={historyReason}
                    onChange={(event) => setHistoryReason(event.target.value)}
                  />
                </label>
                <label>
                  {t.historyStart}
                  <input
                    type="date"
                    value={historyStart}
                    onChange={(event) => setHistoryStart(event.target.value)}
                  />
                </label>
                <label>
                  {t.historyEnd}
                  <input
                    type="date"
                    value={historyEnd}
                    onChange={(event) => setHistoryEnd(event.target.value)}
                  />
                </label>
              </>
            )}
            {(historyFiltersActive || historyReason) && (
              <button type="button" onClick={clearHistoryFilters}>
                {t.clearHistoryFilters}
              </button>
            )}
            {invalidHistoryRange && <p role="alert">{t.invalidHistoryRange}</p>}
            {!!historyEvents?.length && historyFiltersActive && !invalidHistoryRange && (
              <p role="status">
                {matchingHistory.length
                  ? t.matchingHistory
                      .replace("{matched}", matchingHistory.length.toLocaleString(language))
                      .replace("{total}", historyEvents.length.toLocaleString(language))
                  : t.historyNoMatchingChanges}
              </p>
            )}
            {(historyEvents?.length ?? 0) > 1 && (
              <label>
                {t.historyOrder}
                <select
                  value={historyOldestFirst ? "oldest" : "newest"}
                  onChange={(event) => setHistoryOldestFirst(event.target.value === "oldest")}
                >
                  <option value="newest">{t.historyNewest}</option>
                  <option value="oldest">{t.historyOldest}</option>
                </select>
              </label>
            )}
            {orderedHistory.length > 0 && (
              <ul>
                {orderedHistory.map(({ event, changes, accessChange }) => (
                  <li
                    key={event.version}
                    ref={event.version === savedVersion ? savedHistoryEntry : undefined}
                    tabIndex={event.version === savedVersion ? -1 : undefined}
                  >
                    <p>
                      {t.version} {event.version} ·{" "}
                      <time dateTime={event.recordedAt} title={event.recordedAt}>
                        {formatAccessHistoryTime(
                          event.recordedAt,
                          language,
                          session.timeZone,
                        )}
                      </time>
                    </p>
                    <p>{t.reason}: {event.reason}</p>
                    <p>
                      {t.changedBy}: <code>{event.changedBy}</code>
                    </p>
                    {accessChange === "enrolled" && <p>{t.enrollmentCreated}</p>}
                    {event.grant ? (
                      <>
                        <p>
                          {event.grant.capabilityEnabled ? t.enabled : t.disabled}
                        </p>
                        <p>
                          {t.recordedPermissions}:{" "}
                          {sortedPermissions(event.grant.permissions, language)
                            .map((permission) => permissionLabel(permission, language))
                            .join("; ") || t.none}
                        </p>
                      </>
                    ) : (
                      <p>{t.enrollmentRemoved}</p>
                    )}
                    {changes.added.length > 0 && (
                      <p>
                        {t.add}:{" "}
                        {sortedPermissions(changes.added, language)
                          .map((permission) => permissionLabel(permission, language))
                          .join("; ")}
                      </p>
                    )}
                    {changes.removed.length > 0 && (
                      <p>
                        {t.remove}:{" "}
                        {sortedPermissions(changes.removed, language)
                          .map((permission) => permissionLabel(permission, language))
                          .join("; ")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </article>
      )}
    </section>
  );
}
