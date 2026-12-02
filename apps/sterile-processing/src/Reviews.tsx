import {
  isReviewDraftStale,
  releaseBlockReasons,
  REVIEW_TEXT_MAX_LENGTH,
  validReviewText,
} from "./review-draft";
import { packageSafetyLabels } from "./package-safety-text";
import { returnLabels } from "./return-text";
import { recallLabels } from "./recall-text";
import { useEffect, useId, useRef, useState } from "react";
import type {
  LoadReview,
  SterilePackage,
  ReviewSummary,
  ReviewQueueItem,
  SterilizationLoad,
  SterileAuditEvent,
} from "@intrusionshield/sterile-processing";
import { api, ApiError, type Session, type Page } from "./api";
import { labels, type Language } from "./text";
import { cycleLabels } from "./cycle-text";
import { reviewLabels } from "./review-text";
const empty = () => ({
  decision: "" as "" | "release" | "hold" | "reject",
  reason: "",
  reference: "",
  cycleChecked: false,
  indicatorsChecked: false,
  packagesChecked: false,
  profileChecked: false,
  confirmed: false,
});
const checks = [
  "cycleChecked",
  "indicatorsChecked",
  "packagesChecked",
  "profileChecked",
] as const;
export function ReviewWorkspace({
  session,
  language,
  blocked,
  onExpired,
  onDirty,
  onBusy,
  initialRecordId,
}: {
  session: Session;
  language: Language;
  blocked: boolean;
  onExpired: () => void;
  onDirty: (v: boolean) => void;
  onBusy: (v: boolean) => void;
  initialRecordId?: string;
}) {
  const draftHeadingId = useId();
  const textFieldId = useId();
  const t = labels(language),
    p = reviewLabels(language),
    c = cycleLabels(language),
    [tab, setTab] = useState<"queue" | "records">("queue"),
    [selected, setSelected] = useState<{
      kind: "load" | "review";
      id: string;
    } | null>(initialRecordId ? { kind: "load", id: initialRecordId } : null),
    [queue, setQueue] = useState<Page<ReviewQueueItem> | null>(null),
    [rows, setRows] = useState<Page<ReviewSummary> | null>(null),
    [load, setLoad] = useState<SterilizationLoad | null>(null),
    [record, setRecord] = useState<LoadReview | null>(null),
    [past, setPast] = useState<LoadReview | null>(null),
    [historyResult, setHistoryResult] = useState<{
      record: LoadReview;
      page: number;
      retry: number;
      data: Page<SterileAuditEvent> | null;
    } | null>(null),
    [page, setPage] = useState(1),
    [historyRetry, setHistoryRetry] = useState(0),
    [historyPage, setHistoryPage] = useState(1),
    [nonce, setNonce] = useState(0),
    [form, setForm] = useState<{
      requestId: string;
      loadId: string;
      loadCode: string;
      loadVersion: number;
      reviewVersion: number;
    } | null>(null),
    [fields, setFields] = useState(empty),
    [needsReconfirmation, setNeedsReconfirmation] = useState(false),
    [reviewConflict, setReviewConflict] = useState(false),
    [manualRefreshRequested, setManualRefreshRequested] = useState(false),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState<{ decision: LoadReview["decisions"][number]["decision"]; loadCode: string; reviewId: string; decisionNumber?: number } | null>(null),
    [discard, setDiscard] = useState<(() => void) | null>(null),
    [label, setLabel] = useState(false),
    [labelPackage, setLabelPackage] = useState("");
  const [proof, setProof] = useState<SterilePackage | null>(null);
  const saveErrorNotice = useRef<HTMLParagraphElement>(null);
  const focusSaveError = useRef(false);
  const savedDecisionHeading = useRef<HTMLHeadingElement>(null);
  const saveNotice = useRef<HTMLParagraphElement>(null);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const focusHeadingAfterDiscard = useRef(false);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const proofRead = useRef<AbortController | null>(null);
  const pending = useRef<AbortController | null>(null),
    inspection = useRef<AbortController | null>(null),
    exampleKey = useRef(crypto.randomUUID()),
    busy = blocked || saving;
  useEffect(() => {
    const dialog = discardDialog.current;
    if (!discard || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [discard]);
  useEffect(() => {
    if (!discard && focusHeadingAfterDiscard.current) {
      focusHeadingAfterDiscard.current = false;
      reviewHeading.current?.focus();
    }
  }, [discard]);
  useEffect(() => {
    if (notice) saveNotice.current?.focus();
  }, [notice]);
  useEffect(() => {
    if (!saving && focusSaveError.current) {
      focusSaveError.current = false;
      saveErrorNotice.current?.focus();
    }
  }, [saving]);
  useEffect(() => {
    if (form) draftHeading.current?.focus();
  }, [form]);
  useEffect(() => {
    onDirty(!!form);
    return () => onDirty(false);
  }, [form, onDirty]);
  useEffect(() => {
    onBusy(saving);
    return () => onBusy(false);
  }, [saving, onBusy]);
  useEffect(
    () => () => {
      pending.current?.abort();
      inspection.current?.abort();
      proofRead.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setQueue(null);
    setRows(null);
    setLoad(null);
    setRecord(null);
    setPast(null);
    setHistoryResult(null);
    setProof(null);
    proofRead.current?.abort();
    setLabel(false);
    inspection.current?.abort();
    void (async () => {
      try {
        if (selected) {
          let r: LoadReview | null = null,
            l: SterilizationLoad;
          if (selected.kind === "load") {
            l = await api.load(session, selected.id, ac.signal);
            if (l.review) r = await api.review(session, l.review.id, ac.signal);
          } else {
            r = await api.review(session, selected.id, ac.signal);
            l = await api.load(session, r.loadId, ac.signal);
          }
          if (!ac.signal.aborted) {
            setLoad(l);
            setRecord(r);
            setLabelPackage(r?.loadSnapshot.packages[0]?.id ?? "");
          }
        } else if (tab === "queue") {
          const q = await api.reviewQueue(session, page, ac.signal);
          if (!ac.signal.aborted) setQueue(q);
        } else {
          const q = await api.reviews(session, page, ac.signal);
          if (!ac.signal.aborted) setRows(q);
        }
      } catch (e) {
        if (!ac.signal.aborted) {
          if (e instanceof ApiError && e.status === 401) onExpired();
          else setError(e);
        }
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    })();
    return () => ac.abort();
  }, [session, selected, tab, page, nonce, onExpired]);
  useEffect(() => {
    if (!record) return;
    const request = { record, page: historyPage, retry: historyRetry };
    const ac = new AbortController();
    void (async () => {
      try {
        const result = await api.reviewHistory(session, record.id, historyPage, ac.signal);
        if (!ac.signal.aborted) setHistoryResult({ ...request, data: result });
      } catch (e) {
        if (!ac.signal.aborted) {
          if (e instanceof ApiError && e.status === 401) onExpired();
          else setHistoryResult({ ...request, data: null });
        }
      }
    })();
    return () => ac.abort();
  }, [session, record, historyPage, historyRetry, onExpired]);
  const currentHistory =
    historyResult?.record === record &&
    historyResult.page === historyPage &&
    historyResult.retry === historyRetry
      ? historyResult
      : null;
  const history = currentHistory?.data;
  const historyFailed = currentHistory?.data === null;
  function patch(changes: Partial<Omit<ReturnType<typeof empty>, "confirmed">>) {
    if (fields.confirmed) setNeedsReconfirmation(true);
    setFields((current) => ({ ...current, ...changes, confirmed: false }));
  }
  function clear() {
    setNeedsReconfirmation(false);
    setForm(null);
    setReviewConflict(false);
    setManualRefreshRequested(false);
    setFields(empty());
    setDiscard(null);
  }
  function guard(action: () => void) {
    if (busy) return;
    if (form)
      setDiscard(() => () => {
        clear();
        action();
      });
    else {
      clear();
      action();
    }
  }
  function begin() {
    if (!load || !session.canReview) return;
    guard(() => {
      setPast(null);
      setLabel(false);
      setNotice(null);
      setForm({
        requestId: crypto.randomUUID(),
        loadId: load.id,
        loadCode: load.code,
        loadVersion: load.version,
        reviewVersion: record?.version ?? 0,
      });
      setFields(empty());
    });
  }
  const confirmedChecks = checks.filter((key) => fields[key]).length;
  const hasValidReviewText = validReviewText(fields.reason) && validReviewText(fields.reference);
  const reviewDraftStale = isReviewDraftStale(form, load, record);
  const reviewRefreshRequested = manualRefreshRequested || reviewConflict;
  const reviewRefreshFailed = !!(
    form && reviewRefreshRequested && !loading && !load && error
  );
  function refreshReviewRecord() {
    setLoading(true);
    setNonce((current) => current + 1);
  }
  async function save() {
    if (
      !form ||
      !load ||
      reviewDraftStale ||
      reviewConflict ||
      !session.canReview ||
      busy ||
      loading ||
      !fields.decision ||
      !hasValidReviewText ||
      !fields.confirmed ||
      releaseDraftBlocked
    )
      return;
    const ac = new AbortController();
    pending.current = ac;
    setSaving(true);
    setError(null);
    try {
      const r = await api.decideReview(
        session,
        {
          requestId: form.requestId,
          loadId: form.loadId,
          loadVersion: form.loadVersion,
          reviewVersion: form.reviewVersion,
          decision: fields.decision,
          reason: fields.reason,
          reference: fields.reference,
          cycleChecked: fields.cycleChecked,
          indicatorsChecked: fields.indicatorsChecked,
          packagesChecked: fields.packagesChecked,
          profileChecked: fields.profileChecked,
          confirmed: true,
        },
        ac.signal,
      );
      if (ac.signal.aborted) return;
      clear();
      setSelected({ kind: "review", id: r.id });
      setTab("records");
      setHistoryPage(1);
      const savedDecision = r.decisions.find((decision) => decision.requestId === form.requestId);
      setNotice({
        decision: savedDecision?.decision ?? fields.decision,
        loadCode: r.loadSnapshot.code,
        reviewId: r.id,
        decisionNumber: savedDecision?.number,
      });
      setNonce((n) => n + 1);
    } catch (e) {
      if (!ac.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else {
          focusSaveError.current = true;
          if (e instanceof ApiError && e.status === 409 && e.code === "CONFLICT") {
            setReviewConflict(true);
            setFields((current) => ({ ...current, confirmed: false }));
            refreshReviewRecord();
          } else setError(e);
        }
      }
    } finally {
      if (!ac.signal.aborted) setSaving(false);
      pending.current = null;
    }
  }
  async function example() {
    if (
      busy ||
      form ||
      !session.canReview ||
      session.mode !== "local-dummy-preview"
    )
      return;
    const ac = new AbortController();
    pending.current = ac;
    setSaving(true);
    setError(null);
    try {
      const l = await api.reviewExample(session, exampleKey.current, ac.signal);
      if (ac.signal.aborted) return;
      exampleKey.current = crypto.randomUUID();
      setSelected({ kind: "load", id: l.id });
      setForm({
        requestId: crypto.randomUUID(),
        loadId: l.id,
        loadCode: l.code,
        loadVersion: l.version,
        reviewVersion: 0,
      });
      setFields({
        ...empty(),
        reason: "Fictional review demonstration",
        reference: "SIMULATED-REVIEW-CHECKLIST",
      });
      setHistoryPage(1);
      setNonce((n) => n + 1);
    } catch (e) {
      if (!ac.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setError(e);
      }
    } finally {
      if (!ac.signal.aborted) setSaving(false);
      pending.current = null;
    }
  }
  async function inspect(version: number) {
    if (!record || busy || form) return;
    inspection.current?.abort();
    const ac = new AbortController();
    inspection.current = ac;
    try {
      const r = await api.review(session, record.id, ac.signal, version);
      if (!ac.signal.aborted) {
        setPast(r);
        setProof(null);
        proofRead.current?.abort();
        setLabel(false);
      }
    } catch (e) {
      if (!ac.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setError(e);
      }
    }
  }
  async function viewPackage(id: string, version: number) {
    proofRead.current?.abort();
    const ac = new AbortController();
    proofRead.current = ac;
    setProof(null);
    try {
      const pkg = await api.package(session, id, ac.signal, version);
      if (!ac.signal.aborted) setProof(pkg);
    } catch (e) {
      if (!ac.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setError(e);
      }
    }
  }
  async function print() {
    if (
      !record ||
      record.state !== "released" ||
      past ||
      busy ||
      !session.canReview
    )
      return;
    const ac = new AbortController();
    pending.current = ac;
    setSaving(true);
    try {
      const current = await api.review(session, record.id, ac.signal);
      if (ac.signal.aborted) return;
      if (
        current.packageSafetyBlocked ||
        current.recallBlocked ||
        current.returnBlocked ||
        current.state !== "released" ||
        current.version !== record.version
      ) {
        setRecord(current);
        setLabel(false);
        throw new ApiError(409, "REVIEW_BLOCKED");
      }
      window.print();
    } catch (e) {
      if (!ac.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setError(e);
      }
    } finally {
      if (!ac.signal.aborted) setSaving(false);
      pending.current = null;
    }
  }
  const date = (at: string) =>
    new Intl.DateTimeFormat(language === "es" ? "es-PE" : language, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: session.timeZone,
    }).format(new Date(at));
  const actor = (id: string) =>
    session.actors?.[id] === "reviewer"
      ? t.reviewer
      : session.actors?.[id] === "operator"
        ? t.operator
        : session.actors?.[id] === "viewer"
          ? t.viewer
          : id;
  const shown = past ?? record;
  const viewingSavedReview = !!(
    notice && selected?.kind === "review" && selected.id === notice.reviewId
  );
  const savedReviewLoadFailed = viewingSavedReview && !loading && !record && !!error;
  const shownSavedDecisionNumber =
    shown && notice?.reviewId === shown.id
      ? shown.decisions.find((decision) => decision.number === notice.decisionNumber)?.number
      : undefined;
  const source = shown?.loadSnapshot ?? load;
  const releaseBlocks = load ? releaseBlockReasons(load, session.actorId) : [];
  const canRelease = !!load && releaseBlocks.length === 0;
  const releaseDraftBlocked =
    fields.decision === "release" && (!canRelease || confirmedChecks !== checks.length);
  const pkg = record?.loadSnapshot.packages.find((x) => x.id === labelPackage),
    decision = record?.decisions.at(-1);
  return (
    <section>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{t.facility}</p>
          <h1 ref={reviewHeading} tabIndex={-1}>
            {selected ? (source?.code ?? p.title) : p.title}
          </h1>
          <p>{p.intro}</p>
        </div>
        <div className="page-actions">
          <button
            disabled={busy || loading}
            onClick={() =>
              guard(() => {
                setNotice(null);
                if (selected) setSelected(null);
                else setNonce((n) => n + 1);
              })
            }
          >
            {selected ? p.back : t.reload}
          </button>
          {session.canReview &&
            load &&
            !past &&
            (!record || record.state === "held") && (
              <button
                className="primary"
                disabled={busy || loading || !!form}
                onClick={() => begin()}
              >
                {p.review}
              </button>
            )}
          {record?.state === "released" &&
            !record.packageSafetyBlocked &&
            !record.recallBlocked &&
            !record.returnBlocked &&
            !past && (
              <button
                disabled={busy || !!form}
                onClick={() => setLabel((x) => !x)}
              >
                {label ? p.closeLabel : p.label}
              </button>
            )}
        </div>
      </div>
      <div className="tray-tabs" role="group" aria-label={p.title}>
        {(["queue", "records"] as const).map((key) => (
          <button
            key={key}
            disabled={busy}
            aria-pressed={tab === key}
            onClick={() =>
              guard(() => {
                setTab(key);
                setSelected(null);
                setPage(1);
                setNotice(null);
              })
            }
          >
            {p[key]}
          </button>
        ))}
      </div>
      <p className="readonly-note">{p.boundary}</p>
      {record?.packageSafetyBlocked && (
        <p className="alert">{packageSafetyLabels(language).blocked}</p>
      )}
      {record?.returnBlocked && (
        <p className="alert">{returnLabels(language).blocked}</p>
      )}
      {record?.recallBlocked && (
        <p className="alert">{recallLabels(language).blocked}</p>
      )}
      {!session.canReview && <p className="readonly-note">{p.onlyReviewer}</p>}
      {session.canReview &&
        !selected &&
        !form &&
        session.mode === "local-dummy-preview" && (
          <section className="demo-example">
            <button disabled={busy || loading} onClick={() => void example()}>
              {p.example}
            </button>
            <small>{p.exampleHelp}</small>
          </section>
        )}
      {notice && (
        <div>
          <p ref={saveNotice} tabIndex={-1} className="success">
            {p.notice
              .replace("{decision}", p[notice.decision])
              .replace("{load}", () => notice.loadCode)}
            {notice.decisionNumber !== undefined &&
              " " + p.decisionNumber.replace("{number}", notice.decisionNumber.toLocaleString(language)) + "."}
          </p>
          <div role="status">
            {viewingSavedReview && loading && p.savedReviewLoading}
            {!loading && shownSavedDecisionNumber !== undefined && p.savedReviewReady}
          </div>
          {savedReviewLoadFailed && (
            <div>
              <p role="alert" className="alert">{p.savedReviewLoadFailed}</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  saveNotice.current?.focus();
                  refreshReviewRecord();
                }}
              >
                {p.refreshReviewRecord}
              </button>
            </div>
          )}
          {shownSavedDecisionNumber !== undefined && (
            <button type="button" onClick={() => savedDecisionHeading.current?.focus()}>
              {p.viewSavedDecision}
            </button>
          )}
        </div>
      )}
      {!!error && !reviewRefreshFailed && !savedReviewLoadFailed && (
        <p ref={reviewConflict ? null : saveErrorNotice} tabIndex={-1} role="alert" className="alert">
          {error instanceof ApiError && error.code in t
            ? t[error.code as keyof typeof t]
            : t.error}
          <span className="error-help">{t.error}</span>
        </p>
      )}
      <dialog
        ref={discardDialog}
        className="discard"
        role="alertdialog"
        aria-label={t.discard}
        onCancel={(event) => {
          event.preventDefault();
          setDiscard(null);
        }}
      >
        <p>{t.discard}</p>
        <div className="buttons">
          <button type="button" onClick={() => setDiscard(null)}>{t.keep}</button>
          <button type="button" className="danger" onClick={() => discard?.()}>
            {t.discardYes}
          </button>
        </div>
      </dialog>
      {form && session.canReview && (
        <form
          className="panel edit-panel"
          aria-labelledby={draftHeadingId}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="panel-heading">
            <h2 ref={draftHeading} id={draftHeadingId} tabIndex={-1}>
              {p.review}
            </h2>
            <button
              type="button"
              disabled={busy}
              onClick={() => guard(() => {
                focusHeadingAfterDiscard.current = true;
              })}
            >
              {reviewDraftStale || reviewConflict ? p.discardReviewDraft : t.cancel}
            </button>
          </div>
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => {
              setManualRefreshRequested(true);
              refreshReviewRecord();
            }}
          >
            {p.refreshReviewRecord}
          </button>
          <p>{p.reviewerResponsibility}</p>
          <p role="status">
            {reviewRefreshRequested && loading && p.reviewRefreshInProgress}
            {reviewRefreshRequested && !loading && load &&
              (reviewDraftStale || reviewConflict
                ? p.reviewRefreshLoaded
                : p.reviewRefreshMatched)}
          </p>
          {reviewRefreshFailed && (
            <p role="alert" className="alert">{p.reviewRefreshFailed}</p>
          )}
          {(reviewDraftStale || reviewConflict) && (
            <p ref={reviewConflict ? saveErrorNotice : null} tabIndex={-1} role="alert" className="alert">
              {reviewConflict ? p.reviewConflict : p.staleDraft}
            </p>
          )}
          {reviewDraftStale && load?.id === form.loadId && (
            <ul>
              {form.loadVersion !== load.version && (
                <li>
                  {p.reviewVersionChange
                    .replace("{label}", p.loadVersion)
                    .replace("{draft}", String(form.loadVersion))
                    .replace("{current}", String(load.version))}
                </li>
              )}
              {form.reviewVersion !== (record?.version ?? 0) && (
                <li>
                  {p.reviewVersionChange
                    .replace("{label}", p.reviewVersion)
                    .replace("{draft}", form.reviewVersion ? String(form.reviewVersion) : p.noReviewVersion)
                    .replace("{current}", record ? String(record.version) : p.noReviewVersion)}
                </li>
              )}
            </ul>
          )}
          {releaseBlocks.length > 0 && (
            <div className="alert">
              <p>{p.releaseUnavailable}</p>
              <ul>
                {releaseBlocks.map((reason) => <li key={reason}>{p[reason]}</li>)}
              </ul>
            </div>
          )}
          <fieldset disabled={busy || reviewDraftStale || reviewConflict}>
            <div className="form-grid">
              <label>
                {p.decision}
                <select
                  aria-label={p.decision}
                  required
                  value={fields.decision}
                  onChange={(e) =>
                    patch({
                      decision: e.target.value as typeof fields.decision,
                    })
                  }
                >
                  <option value="">{p.choose}</option>
                  <option value="release" disabled={!canRelease}>
                    {p.release}
                  </option>
                  <option value="hold">{p.hold}</option>
                  <option value="reject">{p.reject}</option>
                </select>
              </label>
              {(["reason", "reference"] as const).map((key) => {
                const value = fields[key];
                const id = `${textFieldId}-${key}`;
                const invalid = !!(fields.decision || value) && !validReviewText(value);
                return (
                  <div key={key}>
                    <label>
                      {p[key]}
                      <input
                        required
                        maxLength={REVIEW_TEXT_MAX_LENGTH}
                        aria-describedby={invalid ? `${id}-count ${id}-error` : `${id}-count`}
                        aria-invalid={invalid}
                        value={value}
                        onChange={(e) => patch({ [key]: e.target.value })}
                      />
                    </label>
                    <small id={`${id}-count`}>
                      {p.reviewTextCount
                        .replace("{count}", value.length.toLocaleString(language))
                        .replace("{limit}", REVIEW_TEXT_MAX_LENGTH.toLocaleString(language))}
                    </small>
                    {invalid && (
                      <p id={`${id}-error`} className="error-help">
                        {value.trim() ? p.invalidReviewText : p.missingReviewText}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <fieldset>
              <legend>
                {fields.decision === "release"
                  ? p.requiredEvidenceChecklist
                  : p.evidenceChecklist}
              </legend>
              {checks.map((key) => (
                <label className="check" key={key}>
                  <input
                    type="checkbox"
                    required={fields.decision === "release"}
                    checked={fields[key]}
                    onChange={(e) => patch({ [key]: e.target.checked })}
                  />
                  {p[key]}
                </label>
              ))}
              {fields.decision === "release" && (
                <p role="status">
                  {p.releaseChecklistProgress
                    .replace("{confirmed}", confirmedChecks.toLocaleString(language))
                    .replace("{total}", checks.length.toLocaleString(language))}
                </p>
              )}
            </fieldset>
            {fields.decision && (
              <div>
                <p>
                  {p.selectedDecision
                    .replace("{decision}", p[fields.decision])
                    .replace("{load}", () => form.loadCode)}
                </p>
                <dl>
                  <dt>{p.loadVersion}</dt>
                  <dd>{form.loadVersion}</dd>
                  <dt>{p.reviewVersion}</dt>
                  <dd>{form.reviewVersion || p.noReviewVersion}</dd>
                </dl>
              </div>
            )}
            <label className="check">
              <input
                type="checkbox"
                required
                checked={fields.confirmed}
                onChange={(event) => {
                  const confirmed = event.target.checked;
                  if (confirmed) setNeedsReconfirmation(false);
                  setFields((current) => ({ ...current, confirmed }));
                }}
              />
              {p.confirmed}
            </label>
            <div role="status">
              {needsReconfirmation && <p>{p.reconfirmAfterEdit}</p>}
            </div>
          </fieldset>
          <div className="form-footer">
            <button
              className="primary"
              disabled={
                busy ||
                loading ||
                !load ||
                reviewDraftStale ||
                reviewConflict ||
                !fields.confirmed ||
                !fields.decision ||
                !hasValidReviewText ||
                releaseDraftBlocked
              }
            >
              {busy ? t.saving : p.save}
            </button>
          </div>
        </form>
      )}
      {loading && !viewingSavedReview && !(form && manualRefreshRequested) && (
        <p className="loading" role="status">
          {t.loading}
        </p>
      )}
      {!loading && (queue || rows) && (
        <section className="panel">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{p.load}</th>
                  <th>{p.loadVersion}</th>
                  <th>{t.status}</th>
                  <th>{t.actions}</th>
                </tr>
              </thead>
              <tbody>
                {queue
                  ? queue.items.map((row) => (
                      <tr key={row.id}>
                        <td>{row.code}</td>
                        <td>{row.version}</td>
                        <td>{row.reviewId ? p.held : c[row.state]}</td>
                        <td>
                          <button
                            disabled={busy}
                            onClick={() =>
                              guard(() => {
                                setSelected({ kind: "load", id: row.id });
                                setHistoryPage(1);
                                setNotice(null);
                              })
                            }
                          >
                            {t.details}
                          </button>
                        </td>
                      </tr>
                    ))
                  : rows?.items.map((row) => (
                      <tr key={row.id}>
                        <td>{row.loadCode}</td>
                        <td>{row.loadVersion}</td>
                        <td>
                          {row.returnBlocked
                            ? returnLabels(language).blocked
                            : row.recallBlocked
                              ? recallLabels(language).blocked
                              : p[row.state]}
                        </td>
                        <td>
                          <button
                            disabled={busy}
                            onClick={() =>
                              guard(() => {
                                setSelected({ kind: "review", id: row.id });
                                setHistoryPage(1);
                                setNotice(null);
                              })
                            }
                          >
                            {t.details}
                          </button>
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          {!(queue?.items.length ?? rows?.items.length) && (
            <p>{queue ? p.empty : p.noRecords}</p>
          )}
          <div className="pagination">
            <button
              disabled={busy || page === 1}
              onClick={() => guard(() => setPage((n) => n - 1))}
            >
              {t.previous}
            </button>
            <span>
              {t.page} {page}
            </span>
            <button
              disabled={busy || !(queue?.hasMore ?? rows?.hasMore)}
              onClick={() => guard(() => setPage((n) => n + 1))}
            >
              {t.next}
            </button>
          </div>
        </section>
      )}
      {!loading && source && (
        <>
          <section className="panel">
            <span
              className={
                "badge " + (shown?.state === "rejected" ? "retired" : "")
              }
            >
              {shown ? p[shown.state] : p.unreviewed}
            </span>
            {past && (
              <div className="historical">
                <h2>
                  {p.past} · {past.version}
                </h2>
                <button onClick={() => setPast(null)}>{p.current}</button>
              </div>
            )}
            <dl className="details-grid">
              <div>
                <dt>{p.loadVersion}</dt>
                <dd>{source.version}</dd>
              </div>
              <div>
                <dt>{c.sterilizer}</dt>
                <dd>{source.sterilizer}</dd>
              </div>
              <div>
                <dt>{p.procedure}</dt>
                <dd>
                  {source.profile} · {source.profileVersion}
                </dd>
              </div>
              <div>
                <dt>{p.cycle}</dt>
                <dd>{source.cycleReference}</dd>
              </div>
              <div>
                <dt>{p.cycleEvidence}</dt>
                <dd>{source.cycleEvidence}</dd>
              </div>
              <div>
                <dt>{p.indicatorEvidence}</dt>
                <dd>{source.indicatorEvidence || "—"}</dd>
              </div>
              <div>
                <dt>{c.outcome}</dt>
                <dd>
                  {source.outcome === "passed"
                    ? c.passed
                    : source.outcome === "failed"
                      ? c.failedOutcome
                      : source.outcome === "aborted"
                        ? c.abortedOutcome
                        : "—"}
                </dd>
              </div>
              <div>
                <dt>{c.note}</dt>
                <dd>{source.note || "—"}</dd>
              </div>
              {source.finishedAt && (
                <div>
                  <dt>{c.finishedOn}</dt>
                  <dd>
                    {date(source.finishedAt)} · {actor(source.finishedBy!)}
                  </dd>
                </div>
              )}
              <div>
                <dt>{p.packageCount}</dt>
                <dd>{source.packages.length}</dd>
              </div>
            </dl>
            {shown && shown.state !== "held" && <p>{p.terminal}</p>}
            <p>{p.retained}</p>
          </section>
          <section className="panel">
            <h2>{c.packages}</h2>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{p.package}</th>
                    <th>{c.packageVersion}</th>
                    <th>{t.assemblyCode}</th>
                    <th>{t.actions}</th>
                  </tr>
                </thead>
                <tbody>
                  {source.packages.map((row) => (
                    <tr key={row.id}>
                      <td>{row.code}</td>
                      <td>{row.version}</td>
                      <td>{row.assemblyCode ?? row.assemblyId}</td>
                      <td>
                        <button
                          disabled={busy}
                          onClick={() => void viewPackage(row.id, row.version)}
                        >
                          {p.packageDetails}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {proof && (
            <section className="panel">
              <h2>{p.packageEvidence}</h2>
              <p>
                {proof.code} · {p.version} {proof.version} · {proof.material} ·{" "}
                {proof.materialLot}
              </p>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{t.code}</th>
                      <th>{t.type}</th>
                      <th>{p.reference}</th>
                      <th>{p.actor}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {proof.inspectionProofs.map((row) => (
                      <tr key={row.instrumentId}>
                        <td>
                          {
                            proof.assemblySnapshot.instruments.find(
                              (i) => i.id === row.instrumentId,
                            )?.code
                          }
                        </td>
                        <td>
                          {
                            proof.assemblySnapshot.instruments.find(
                              (i) => i.id === row.instrumentId,
                            )?.instrumentTypeName
                          }
                        </td>
                        <td>
                          {row.procedure} · {row.procedureVersion}
                          <small>{row.evidence}</small>
                        </td>
                        <td>
                          {actor(row.actorId)}
                          <small>{date(row.at)}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          {shown && (
            <section className="panel">
              <h2>{p.checks}</h2>
              {shown.decisions.map((d) => (
                <article className="cleaning-attempt" key={d.number}>
                  <h3
                    ref={d.number === shownSavedDecisionNumber ? savedDecisionHeading : null}
                    tabIndex={d.number === shownSavedDecisionNumber ? -1 : undefined}
                  >
                    {p.decisionNumber.replace("{number}", d.number.toLocaleString(language))} · {p[d.decision]}
                  </h3>
                  <p>
                    {date(d.at)} · {actor(d.actorId)}
                  </p>
                  <p>
                    {p.reason}: {d.reason}
                  </p>
                  <p>
                    {p.reference}: {d.reference}
                  </p>
                  <ul>
                    {checks.map((key) => (
                      <li key={key}>
                        {p[key]} {d[key] ? p.yes : p.no}
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </section>
          )}
          {label &&
            record?.state === "released" &&
            !record.packageSafetyBlocked &&
            !record.recallBlocked &&
            !record.returnBlocked &&
            !past &&
            pkg &&
            decision && (
              <section className="panel">
                <div className="panel-heading">
                  <h2>{p.label}</h2>
                  {session.canReview && (
                    <button disabled={busy} onClick={() => void print()}>
                      {p.print}
                    </button>
                  )}
                </div>
                <label>
                  {p.selectPackage}
                  <select
                    aria-label={p.selectPackage}
                    value={labelPackage}
                    onChange={(e) => setLabelPackage(e.target.value)}
                  >
                    {record.loadSnapshot.packages.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.code}
                      </option>
                    ))}
                  </select>
                </label>
                <p>{p.labelHelp}</p>
                <section className="package-label" aria-label={p.label}>
                  <strong className="label-warning">{p.labelTitle}</strong>
                  <p>
                    <strong>{p.labelNote}</strong>
                  </p>
                  <p>Ruby · {session.facilityName ?? t.facility}</p>
                  <h2>{pkg.code}</h2>
                  <p>{pkg.trayName ?? pkg.assemblyCode}</p>
                  <p>
                    {packageSafetyLabels(language).mode}:{" "}
                    {pkg.shelfLife
                      ? packageSafetyLabels(language)[pkg.shelfLife.mode]
                      : packageSafetyLabels(language).not_recorded}
                  </p>
                  {pkg.shelfLife && (
                    <p>
                      {packageSafetyLabels(language).reference}:{" "}
                      {pkg.shelfLife.reference} · {pkg.shelfLife.revision}
                      {pkg.shelfLife.expiresAt
                        ? ` · ${packageSafetyLabels(language).expiry}: ${pkg.shelfLife.expiresAt}`
                        : ""}
                    </p>
                  )}
                  <p>
                    {p.load}: {record.loadSnapshot.code} · {record.loadVersion}
                  </p>
                  <p>
                    {p.cycle}: {record.loadSnapshot.cycleReference}
                  </p>
                  <p>
                    {p.actor}: {actor(decision.actorId)}
                  </p>
                  <p>
                    {p.at}: {date(decision.at)}
                  </p>
                  <p>
                    {p.reference}: {decision.reference}
                  </p>
                  <p>
                    {p.reviewVersion}: {record.version}
                  </p>
                  <p>
                    {p.identifier}: RSP-REL-1:{record.id}:{record.version}:
                    {pkg.id}
                  </p>
                  <small>{p.labelHelp}</small>
                </section>
              </section>
            )}
          {record && (
            <section className="panel history">
              <h2>{p.history}</h2>
              <div role="status">
                {!history && !historyFailed &&
                  p.historyPageLoading.replace("{page}", historyPage.toLocaleString(language))}
                {history?.items.length === 0 && p.historyPageEmpty}
              </div>
              {historyFailed && (
                <>
                  <p role="alert" className="alert">
                    {p.historyLoadFailed.replace("{page}", historyPage.toLocaleString(language))}
                  </p>
                  <button type="button" disabled={busy} onClick={() => setHistoryRetry((n) => n + 1)}>
                    {p.retryHistory}
                  </button>
                </>
              )}
              {!!history?.items.length && (
                <ol>
                  {history.items.map((h) => (
                    <li key={h.id}>
                      <span className="timeline-dot" />
                      <div>
                        <strong>
                          {p.review} · {h.version}
                        </strong>
                        <time dateTime={h.at}>{date(h.at)}</time>
                        <small>{actor(h.actorId)}</small>
                        <p>{h.reason}</p>
                        <button
                          className="text-button"
                          disabled={busy || !!form}
                          onClick={() => void inspect(h.version)}
                        >
                          {p.viewVersion} {h.version}
                        </button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              <div className="pagination">
                <button
                  disabled={busy || !!form || historyPage === 1}
                  onClick={() => setHistoryPage((n) => n - 1)}
                >
                  {t.previous}
                </button>
                <span>
                  {t.page} {historyPage}
                </span>
                <button
                  disabled={busy || !!form || !history?.hasMore}
                  onClick={() => setHistoryPage((n) => n + 1)}
                >
                  {t.next}
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
