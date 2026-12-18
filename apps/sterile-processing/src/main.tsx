import { ReportsHub } from "./ReportsHub";
import { reportsHubLabels } from "./reports-hub-text";
import { PerformanceWorkspace } from "./Performance";
import { ConsumablesWorkspace } from "./Consumables";
import { consumableLabels } from "./consumable-text";
import { performanceLabels } from "./performance-text";
import { EquipmentWorkspace } from "./Equipment";
import { equipmentLabels } from "./equipment-text";
import { ProcedureWorkspace } from "./Procedures";
import { procedureLabels } from "./procedure-text";
import { LoanerWorkspace } from "./Loaners";
import { loanerLabels } from "./loaner-text";
import { serviceLabels } from "./service-text";
import {Catalogue,Exchange} from "./Catalogue";
import { Dashboard } from "./Dashboard";
import { dashboardLabels } from "./dashboard-text";
import type { DashboardWorkspace } from "@intrusionshield/sterile-processing";
import { InstrumentScan, InstrumentLabel } from "./InstrumentScan";
import { scanLabels } from "./scan-text";
import { MaintenancePanel } from "./Maintenance";
import { maintenanceLabels, maintenanceEvent } from "./maintenance-text";
import { TraceabilityWorkspace } from "./Traceability";
import { traceLabels } from "./trace-text";
import { ReturnWorkspace } from "./Returns";
import { returnLabels } from "./return-text";
import { RecallWorkspace } from "./Recalls";
import { recallLabels } from "./recall-text";
import { DistributionWorkspace } from "./Distribution";
import { distributionLabels } from "./distribution-text";
import { ReviewWorkspace } from "./Reviews";
import { reviewLabels } from "./review-text";
import { CycleWorkspace } from "./Cycles";
import { cycleLabels } from "./cycle-text";
import { PackagingWorkspace } from "./Packaging";
import { packagingLabels } from "./packaging-text";
import { ProcessingWorkspace } from "./Processing";
import { processingLabels } from "./processing-text";
import { TrayWorkspace } from "./Trays";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  Instrument,
  InstrumentType,
  SterileAuditEvent,
} from "@intrusionshield/sterile-processing";
import {
  api,
  ApiError,
  browserAuthentication,
  type Session,
  type Page,
} from "./api";
import { browserAuthText } from "./browser-auth-text";
import { labels, type Language } from "./text";
import "./style.css";

type Text = ReturnType<typeof labels>;
const emptyFields = () => ({
  code: "",
  name: "",
  manufacturer: "",
  model: "",
  instrumentTypeId: "",
  serialNumber: "",
  reason: "",
  confirmed: false,
});
function errorText(error: unknown, t: Text) {
  return error instanceof ApiError && error.code in t
    ? t[error.code as keyof Text]
    : t.error;
}
function App() {
  const [language, setLanguage] = useState<Language>(() => {
    try {
      const value = localStorage.getItem("ruby-sterile-language");
      return value === "en" || value === "fr" || value === "es"
        ? value
        : document.documentElement.lang === "en"
          ? "en"
          : "es";
    } catch {
      return "es";
    }
  });
  const t = labels(language),
    authText = browserAuthText[language],
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [session, setSession] = useState<Session | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState<unknown>(null),
    [expired, setExpired] = useState(false),
    [role, setRole] = useState<"operator" | "viewer" | "reviewer">("operator");
  const request = useRef<AbortController | null>(null);
  const boot = useCallback(async () => {
    request.current?.abort();
    const c = new AbortController();
    request.current = c;
    setLoading(true);
    setError(null);
    try {
      const value = await api.session(c.signal);
      if (!c.signal.aborted) setSession(value);
    } catch (e) {
      if (!c.signal.aborted) setError(e);
    } finally {
      if (!c.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }, []);
  useEffect(() => {
    void boot();
    return () => request.current?.abort();
  }, [boot]);
  useEffect(() => {
    document.documentElement.lang = language === "es" ? "es-PE" : language;
    document.title = "Ruby · " + t.product;
    try {
      localStorage.setItem("ruby-sterile-language", language);
    } catch {
      /* Language preferences are optional. */
    }
  }, [language, t.product]);
  const end = useCallback(() => {
    setPassword("");
    setSession(null);
    setExpired(true);
    void boot();
  }, [boot]);
  useEffect(() => {
    if (!session?.authenticated) return;
    const remaining = session.expiresAt - Date.now();
    if (remaining <= 0) {
      end();
      return;
    }
    const timer = setTimeout(end, remaining);
    return () => clearTimeout(timer);
  }, [session, end]);
  useEffect(() => {
    if (!browserAuthentication || !session?.authenticated) return;
    const check = () => {
      if (Date.now() >= session.expiresAt) end();
      else void boot();
    };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [session, end, boot]);
  async function authentication(kind: "login" | "logout") {
    if (!session || request.current) return;
    const c = new AbortController();
    request.current = c;
    setLoading(true);
    setError(null);
    try {
      const value =
        kind === "login"
          ? await api.login(role, session, c.signal, { username, password })
          : await api.logout(session, c.signal);
      if (!c.signal.aborted) {
        setSession(value);
        setExpired(false);
      }
    } catch (e) {
      if (!c.signal.aborted) {
        if (
          e instanceof ApiError &&
          e.status === 401 &&
          !(browserAuthentication && kind === "login")
        ) {
          end();
          return;
        }
        setError(e);
      }
    } finally {
      setPassword("");
      if (!c.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }
  return (
    <div className="shell">
      <header className="masthead">
        <div className="brand" aria-label="Ruby">
          <span className="gem" aria-hidden="true">
            ◆
          </span>
          <strong>ruby</strong>
          <span className="brand-rule" />
          <span>{t.product}</span>
        </div>
        <div className="account">
          <label>
            {t.language}
            <select
              aria-label={t.language}
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
            >
              <option value="es">Español</option>
              <option value="en">English</option>
              <option value="fr">Français</option>
            </select>
          </label>
          {session?.authenticated && (
            <span className="user">
              {t.signedIn}
              <strong>
                {browserAuthentication
                  ? (session.displayName ?? authText.account)
                  : session.role === "operator"
                    ? t.operator
                    : session.role === "reviewer"
                      ? t.reviewer
                      : t.viewer}
              </strong>
            </span>
          )}
        </div>
      </header>
      <div className="demo-banner">
        <span aria-hidden="true">●</span>{" "}
        {session?.trial
          ? `Tiger · ${session.trial.name} · ${{ en: "Trial through", es: "Prueba hasta", fr: "Essai jusqu’au" }[language]} ${session.trial.until} UTC · ${{ en: "Fictional data only", es: "Solo datos ficticios", fr: "Données fictives uniquement" }[language]}`
          : browserAuthentication
            ? authText.banner
            : t.demo}
      </div>
      {!!error && (
        <p className="alert global-alert" role="alert">
          {browserAuthentication &&
          error instanceof ApiError &&
          error.status === 401
            ? authText.invalid
            : errorText(error, t)}{" "}
          <button onClick={() => void boot()}>{t.tryAgain}</button>
        </p>
      )}
      {session?.authenticated ? (
        <Workspace
          key={session.actorId + ":" + session.facilityId}
          session={session}
          language={language}
          t={t}
          onLogout={() => authentication("logout")}
          onExpired={end}
          blocked={loading}
        />
      ) : (
        <main className="welcome">
          <section className="welcome-copy">
            <p className="eyebrow">RUBY · STERILE PROCESSING</p>
            <h1>{t.subtitle}</h1>
            <p>{browserAuthentication ? authText.intro : t.intro}</p>
            <div className="welcome-line" />
            <p className="muted">{t.notReleased}</p>
          </section>
          <section className="login-card">
            <h2>{browserAuthentication ? authText.title : t.loginTitle}</h2>
            <p>{browserAuthentication ? authText.help : t.loginText}</p>
            {expired && (
              <p role="status" className="alert">
                {t.expired}
              </p>
            )}
            {browserAuthentication ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void authentication("login");
                }}
              >
                <label>
                  {authText.username}
                  <input
                    autoComplete="username"
                    value={username}
                    maxLength={200}
                    required
                    disabled={loading}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
                <label>
                  {authText.password}
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    maxLength={1024}
                    required
                    disabled={loading}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                <button
                  className="primary full"
                  disabled={
                    loading || !session || !username.trim() || !password
                  }
                >
                  {loading ? t.loading : authText.enter}
                </button>
              </form>
            ) : (
              <>
                <div className="roles">
                  {(["operator", "viewer", "reviewer"] as const).map((r) => (
                    <button
                      className={"role-card " + (role === r ? "chosen" : "")}
                      key={r}
                      aria-pressed={role === r}
                      disabled={loading}
                      onClick={() => setRole(r)}
                    >
                      <strong>
                        {r === "operator"
                          ? t.operator
                          : r === "reviewer"
                            ? t.reviewer
                            : t.viewer}
                      </strong>
                      <span>
                        {r === "operator"
                          ? t.operatorHelp
                          : r === "reviewer"
                            ? t.reviewerHelp
                            : t.viewerHelp}
                      </span>
                    </button>
                  ))}
                </div>
                <button
                  className="primary full"
                  disabled={loading || !session}
                  onClick={() => void authentication("login")}
                >
                  {loading ? t.loading : t.enter}
                  <span aria-hidden="true">→</span>
                </button>
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
function Workspace({
  session,
  language,
  t,
  onLogout,
  onExpired,
  blocked,
}: {
  session: Session;
  blocked: boolean;
  language: Language;
  t: Text;
  onLogout: () => Promise<void>;
  onExpired: () => void;
}) {
  const [tab, setTab] = useState<
      | "reports"
      | "consumables"
      | "performance"
      | "equipment"
      | "procedures"
      | "loaners"
      | "dashboard"
      | "instruments"
      | "types"
      | "trays"
      | "processing"
      | "packaging"
      | "cycles"
      | "reviews"
      | "distribution"
      | "traceability"
      | "returns"
      | "recalls"
    >("dashboard"),
    [page, setPage] = useState(1),
    [historyPage, setHistoryPage] = useState(1),
    [selected, setSelected] = useState<string | null>(null),
    [nonce, setNonce] = useState(0);
  const [loanerTarget, setLoanerTarget] = useState<string | undefined>();
  const [dashboardTarget, setDashboardTarget] = useState<{
    workspace: DashboardWorkspace;
    id: string;
    countId?: string;
  } | null>(null);
  const [instruments, setInstruments] = useState<Page<Instrument> | null>(null),
    [types, setTypes] = useState<Page<InstrumentType> | null>(null),
    [options, setOptions] = useState<InstrumentType[]>([]),
    [detail, setDetail] = useState<Instrument | null>(null),
    [history, setHistory] = useState<Page<SterileAuditEvent> | null>(null);
  const [loading, setLoading] = useState(true),
    [saving, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState<
      "createdType" | "createdInstrument" | "retiredSuccess" | null
    >(null),
    [filter, setFilter] = useState("");
  const [form, setForm] = useState<{
      kind: "type" | "instrument" | "retire";
      requestId: string;
    } | null>(null),
    [fields, setFields] = useState(emptyFields),
    [discard, setDiscard] = useState<(() => void) | null>(null);
  const [trayDirty, setTrayDirty] = useState(false),
    [trayBusy, setTrayBusy] = useState(false),
    [trayReset, setTrayReset] = useState(0);
  const [scanBusy, setScanBusy] = useState(false),
    [scanMatched, setScanMatched] = useState(false);
  const busy = saving || blocked || trayBusy || scanBusy;
  const pending = useRef<AbortController | null>(null),
    read = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      read.current?.abort();
    },
    [],
  );
  useEffect(() => {
    const c = new AbortController();
    read.current = c;
    setLoading(true);
    setInstruments(null);
    setTypes(null);
    setDetail(null);
    setHistory(null);
    setError(null);
    void (async () => {
      try {
        if (
          tab === "reports" ||
          tab === "consumables" ||
          tab === "performance" ||
          tab === "equipment" ||
          tab === "procedures" ||
          tab === "loaners" ||
          tab === "dashboard" ||
          tab === "trays" ||
          tab === "processing" ||
          tab === "packaging" ||
          tab === "cycles" ||
          tab === "reviews" ||
          tab === "distribution" ||
          tab === "recalls" ||
          tab === "returns" ||
          tab === "traceability"
        ) {
          setLoading(false);
          return;
        }
        const all = await api.allTypes(session, c.signal);
        if (c.signal.aborted) return;
        setOptions(all);
        if (selected) {
          const [item, events] = await Promise.all([
            api.instrument(session, selected, c.signal),
            api.history(session, selected, historyPage, c.signal),
          ]);
          if (!c.signal.aborted) {
            setDetail(item);
            setHistory(events);
          }
        } else if (tab === "types") {
          const value = await api.types(session, page, c.signal);
          if (!c.signal.aborted) setTypes(value);
        } else {
          const value = await api.instruments(session, page, c.signal);
          if (!c.signal.aborted) setInstruments(value);
        }
      } catch (e) {
        if (!c.signal.aborted) {
          if (e instanceof ApiError && e.status === 401) onExpired();
          else setError(e);
        }
      } finally {
        if (!c.signal.aborted) setLoading(false);
      }
    })();
    return () => c.abort();
  }, [session, tab, page, selected, historyPage, nonce, onExpired]);
  const dirty =
    trayDirty ||
    (!!form &&
      (Object.entries(fields).some(
        ([key, value]) => key !== "confirmed" && !!value,
      ) ||
        fields.confirmed));
  useEffect(() => {
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  useEffect(() => {
    if (discard) document.getElementById("discard-keep")?.focus();
  }, [discard]);

  function clear() {
    setScanMatched(false);
    setTrayDirty(false);
    setTrayReset((n) => n + 1);
    setForm(null);
    setFields(emptyFields());
    setDiscard(null);
  }
  function guard(action: () => void) {
    if (busy) return;
    if (dirty)
      setDiscard(() => () => {
        clear();
        action();
      });
    else {
      clear();
      action();
    }
  }
  function begin(kind: NonNullable<typeof form>["kind"]) {
    guard(() => {
      setForm({ kind, requestId: crypto.randomUUID() });
      setFields(emptyFields());
      setError(null);
      setNotice(null);
    });
  }
  function navigate(
    target:
      | "reports"
      | "consumables"
      | "performance"
      | "equipment"
      | "procedures"
      | "loaners"
      | "dashboard"
      | "instruments"
      | "types"
      | "trays"
      | "processing"
      | "packaging"
      | "cycles"
      | "reviews"
      | "distribution"
      | "traceability"
      | "returns"
      | "recalls",
  ) {
    guard(() => {
      setLoanerTarget(undefined);
      setDashboardTarget(null);
      setSelected(null);
      setTab(target);
      setPage(1);
      setFilter("");
      setNotice(null);
    });
  }
  function next(workspace:DashboardWorkspace,id?:string){
    guard(()=>{setSelected(null);setDashboardTarget(id?{workspace,id}:null);setTab(workspace);setPage(1);setFilter("");setNotice(null)})
  }
  async function save() {
    if (!form || pending.current) return;
    const c = new AbortController();
    pending.current = c;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (form.kind === "type") {
        await api.createType(
          session,
          {
            requestId: form.requestId,
            code: fields.code,
            name: fields.name,
            manufacturer: fields.manufacturer,
            model: fields.model,
          },
          c.signal,
        );
        if (c.signal.aborted) return;
        setNotice("createdType");
        setTab("types");
        setPage(1);
      } else if (form.kind === "instrument") {
        const item = await api.register(
          session,
          {
            requestId: form.requestId,
            instrumentTypeId: fields.instrumentTypeId,
            code: fields.code,
            serialNumber: fields.serialNumber,
          },
          c.signal,
        );
        if (c.signal.aborted) return;
        setNotice("createdInstrument");
        setSelected(item.id);
        setHistoryPage(1);
      } else {
        if (!detail || !fields.confirmed) return;
        await api.retire(
          session,
          detail.id,
          {
            requestId: form.requestId,
            version: detail.version,
            reason: fields.reason,
          },
          c.signal,
        );
        if (c.signal.aborted) return;
        setNotice("retiredSuccess");
        setHistoryPage(1);
      }
      clear();
      setNonce((n) => n + 1);
    } catch (e) {
      if (!c.signal.aborted) {
        if (e instanceof ApiError && e.status === 401) onExpired();
        else setError(e);
      }
    } finally {
      pending.current = null;
      if (!c.signal.aborted) setBusy(false);
    }
  }
  const patch = (value: Partial<typeof fields>) =>
    setFields((f) => ({ ...f, ...value }));
  const name = (id: string) => options.find((v) => v.id === id)?.name ?? "—";
  const date = (value: string) =>
    new Intl.DateTimeFormat(
      language === "es" ? "es-PE" : language === "fr" ? "fr-FR" : "en-US",
      {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: session.timeZone ?? "America/Lima",
      },
    ).format(new Date(value));
  const query = filter.trim().toLocaleLowerCase();
  const shownInstruments =
    instruments?.items.filter((i) =>
      (i.code + " " + i.serialNumber + " " + name(i.instrumentTypeId))
        .toLocaleLowerCase()
        .includes(query),
    ) ?? [];
  const shownTypes =
    types?.items.filter((i) =>
      (i.code + " " + i.name + " " + i.manufacturer + " " + i.model)
        .toLocaleLowerCase()
        .includes(query),
    ) ?? [];
  const pagination = (
    n: number,
    more: boolean,
    change: (n: number) => void,
  ) => (
    <div className="pagination">
      <button
        disabled={busy || loading || n <= 1}
        onClick={() =>
          guard(() => {
            setFilter("");
            change(n - 1);
          })
        }
      >
        {t.previous}
      </button>
      <span>
        {t.page} {n}
      </span>
      <button
        disabled={busy || loading || !more}
        onClick={() =>
          guard(() => {
            setFilter("");
            change(n + 1);
          })
        }
      >
        {t.next}
      </button>
    </div>
  );
  return (
    <div className="workspace">
      <aside className="sidebar">
        <p className="eyebrow">STERILE PROCESSING</p>
        <nav aria-label={t.product}>
          <button
            aria-current={tab === "dashboard" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("dashboard")}
          >
            {dashboardLabels(language).title}
          </button>
          <button
            aria-current={
              tab === "instruments" && !selected ? "page" : undefined
            }
            disabled={busy}
            onClick={() => navigate("instruments")}
          >
            <span aria-hidden="true">▤</span>
            {t.instruments}
          </button>
          <button
            aria-current={tab === "types" && !selected ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("types")}
          >
            <span aria-hidden="true">▦</span>
            {t.types}
          </button>
          <button
            aria-current={tab === "trays" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("trays")}
          >
            <span aria-hidden="true">▣</span>
            {t.trays}
          </button>
          <button
            aria-current={tab === "processing" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("processing")}
          >
            <span aria-hidden="true">↻</span>
            {processingLabels(language).title}
          </button>
          <button
            aria-current={tab === "packaging" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("packaging")}
          >
            <span aria-hidden="true">▣</span>
            {packagingLabels(language).title}
          </button>
          <button
            aria-current={tab === "cycles" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("cycles")}
          >
            <span aria-hidden="true">◷</span>
            {cycleLabels(language).title}
          </button>
          <button
            aria-current={tab === "reviews" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("reviews")}
          >
            <span aria-hidden="true">✓</span>
            {reviewLabels(language).title}
          </button>
          <button
            aria-current={tab === "distribution" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("distribution")}
          >
            <span aria-hidden="true">↗</span>
            {distributionLabels(language).title}
          </button>
          <button
            aria-current={tab === "traceability" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("traceability")}
          >
            <span aria-hidden="true">⌕</span> {traceLabels(language).title}
          </button>
          <button
            aria-current={tab === "consumables" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("consumables")}
          >
            {consumableLabels(language).title}
          </button>
          <button
            aria-current={tab === "reports" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("reports")}
          >
            {reportsHubLabels(language).title}
          </button>
          <button
            aria-current={tab === "performance" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("performance")}
          >
            <span aria-hidden="true">▥</span>{" "}
            {performanceLabels(language).title}
          </button>
          <button
            aria-current={tab === "equipment" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("equipment")}
          >
            <span aria-hidden="true">⚙</span> {equipmentLabels(language).title}
          </button>
          <button
            aria-current={tab === "procedures" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("procedures")}
          >
            ▤ {procedureLabels(language).title}
          </button>
          <button
            aria-current={tab === "loaners" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("loaners")}
          >
            ↔ {loanerLabels(language).title}
          </button>
          <button
            aria-current={tab === "returns" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("returns")}
          >
            ↩ {returnLabels(language).title}
          </button>
          <button
            aria-current={tab === "recalls" ? "page" : undefined}
            disabled={busy}
            onClick={() => navigate("recalls")}
          >
            <span aria-hidden="true">!</span>
            {recallLabels(language).title}
          </button>
        </nav>
        <div className="sidebar-bottom">
          <p>{session.trial?.name ?? t.facility}</p>
          {session.trial ? (
            <p>
              {
                {
                  en: "To sign out, close all private windows.",
                  es: "Para salir, cierre todas las ventanas privadas.",
                  fr: "Pour quitter, fermez toutes les fenêtres privées.",
                }[language]
              }
            </p>
          ) : (
            <button
              disabled={busy}
              onClick={() =>
                guard(() => {
                  void onLogout();
                })
              }
            >
              {t.signOut} <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      </aside>
      <main className="content">
        {tab === "instruments" && !selected && (
          <InstrumentScan
            session={session}
            language={language}
            blocked={busy || dirty}
            onBusy={setScanBusy}
            onExpired={onExpired}
            onOpen={(i) => {
              setScanMatched(true);
              setSelected(i.id);
              setHistoryPage(1);
              setNotice(null);
              setNonce((n) => n + 1);
            }}
          />
        )}
        {scanMatched && selected && !loading && (
          <p className="success" role="status">
            {scanLabels(language).matched}
          </p>
        )}
        {detail?.recall && (
          <p className="alert">
            {recallLabels(language).blocked} · {detail.recall.caseCode}
          </p>
        )}
        {tab !== "reports" &&
          tab !== "consumables" &&
          tab !== "performance" &&
          tab !== "equipment" &&
          tab !== "procedures" &&
          tab !== "loaners" &&
          tab !== "dashboard" &&
          tab !== "trays" &&
          tab !== "processing" &&
          tab !== "packaging" &&
          tab !== "cycles" &&
          tab !== "reviews" &&
          tab !== "distribution" &&
          tab !== "recalls" &&
          tab !== "returns" &&
          tab !== "traceability" && (
            <div className="page-heading">
              <div>
                <p className="eyebrow">{t.facility}</p>
                <h1>
                  {selected
                    ? (detail?.code ?? t.instruments)
                    : tab === "types"
                      ? t.types
                      : t.instruments}
                </h1>
                <p>
                  {selected
                    ? t.notReleased
                    : tab === "types"
                      ? t.typeHelp
                      : t.instrumentHelp}
                </p>
              </div>
              <div className="page-actions">
                {selected ? (
                  <button
                    aria-label={t.back}
                    disabled={busy}
                    onClick={() =>
                      guard(() => {
                        setSelected(null);
                        setNotice(null);
                      })
                    }
                  >
                    ← {t.back}
                  </button>
                ) : (
                  <button
                    disabled={busy || loading}
                    onClick={() => guard(() => setNonce((n) => n + 1))}
                  >
                    {t.reload}
                  </button>
                )}
                {session.canWrite && tab === "instruments" && !selected && (
                  <button
                    disabled={busy || loading || !!form}
                    onClick={async () => {
                      const c = new AbortController();
                      pending.current = c;
                      setBusy(true);
                      setError(null);
                      try {
                        const i = await api.prepareMaintenance(
                          session,
                          crypto.randomUUID(),
                          c.signal,
                        );
                        if (!c.signal.aborted) setSelected(i.id);
                      } catch (e) {
                        if (!c.signal.aborted) {
                          if (e instanceof ApiError && e.status === 401)
                            onExpired();
                          else setError(e);
                        }
                      } finally {
                        if (!c.signal.aborted) setBusy(false);
                      }
                    }}
                  >
                    {maintenanceLabels(language).prepare}
                  </button>
                )}
                {session.mode === "local-dummy-preview" &&
                  session.canWrite &&
                  tab === "instruments" &&
                  !selected && (
                    <button
                      disabled={busy || loading || !!form}
                      onClick={async () => {
                        const c = new AbortController();
                        pending.current = c;
                        setBusy(true);
                        setError(null);
                        try {
                          const i = await api.prepareServiceThreshold(
                            session,
                            crypto.randomUUID(),
                            c.signal,
                          );
                          if (!c.signal.aborted) setSelected(i.id);
                        } catch (e) {
                          if (!c.signal.aborted) {
                            if (e instanceof ApiError && e.status === 401)
                              onExpired();
                            else setError(e);
                          }
                        } finally {
                          if (!c.signal.aborted) setBusy(false);
                        }
                      }}
                    >
                      {serviceLabels(language).prepare}
                    </button>
                  )}
                {session.canWrite && !selected && (
                  <button
                    aria-label={tab === "types" ? t.newType : t.newInstrument}
                    className="primary"
                    disabled={busy || loading || !!form}
                    onClick={() =>
                      begin(tab === "types" ? "type" : "instrument")
                    }
                  >
                    ＋ {tab === "types" ? t.newType : t.newInstrument}
                  </button>
                )}
              </div>
            </div>
          )}
        {session.role === "viewer" &&
          !session.canInspect &&
          !session.canCorrectReceipt &&
          !session.canCancelReceipt && (
            <p className="readonly-note">{t.viewerNotice}</p>
          )}
        {notice && (
          <p className="success" role="status">
            ✓ {t[notice]}
          </p>
        )}
        {!!error && (
          <p className="alert" role="alert">
            {errorText(error, t)}
            <span className="error-help">{t.error}</span>
          </p>
        )}
        {discard && (
          <section
            className="discard"
            role="alertdialog"
            aria-modal="false"
            aria-label={t.discard}
          >
            <p>{t.discard}</p>
            <div className="buttons">
              <button className="danger" onClick={() => discard()}>
                {t.discardYes}
              </button>
              <button id="discard-keep" onClick={() => setDiscard(null)}>
                {t.keep}
              </button>
            </div>
          </section>
        )}
        {tab==="types"&&!form&&!loading&&<Exchange session={session} items={options} saved={()=>setNonce(n=>n+1)}/>}
        {form && session.canWrite && (
          <form
            className="panel edit-panel"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="panel-heading">
              <h2>
                {form.kind === "type"
                  ? t.newType
                  : form.kind === "instrument"
                    ? t.newInstrument
                    : t.retireTitle}
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={() => guard(() => {})}
              >
                {t.cancel}
              </button>
            </div>
            <fieldset disabled={busy}>
              {form.kind === "retire" ? (
                <>
                  <p>{t.retireHelp}</p>
                  <label>
                    {t.retireReason}
                    <textarea
                      required
                      maxLength={500}
                      value={fields.reason}
                      onChange={(e) => patch({ reason: e.target.value })}
                    />
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={fields.confirmed}
                      onChange={(e) => patch({ confirmed: e.target.checked })}
                    />
                    {t.retireConfirm}
                  </label>
                </>
              ) : (
                <>
                  <div className="form-grid">
                    <label>
                      {t.code}
                      <input
                        autoFocus
                        required
                        maxLength={100}
                        pattern="[A-Za-z0-9][A-Za-z0-9._-]*"
                        autoComplete="off"
                        value={fields.code}
                        onChange={(e) => patch({ code: e.target.value })}
                      />
                      <small>{t.codeHelp}</small>
                    </label>
                    {form.kind === "type" ? (
                      <label>
                        {t.name}
                        <input
                          required
                          maxLength={200}
                          value={fields.name}
                          onChange={(e) => patch({ name: e.target.value })}
                        />
                      </label>
                    ) : (
                      <label>
                        {t.type}
                        <select
                          aria-label={t.type}
                          required
                          value={fields.instrumentTypeId}
                          onChange={(e) =>
                            patch({ instrumentTypeId: e.target.value })
                          }
                        >
                          <option value="">{t.chooseType}</option>
                          {options.filter(o=>o.active!==false).map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name} · {o.code}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {form.kind === "type" ? (
                      <>
                        <label>
                          {t.manufacturerOptional}
                          <input
                            maxLength={200}
                            value={fields.manufacturer}
                            onChange={(e) =>
                              patch({ manufacturer: e.target.value })
                            }
                          />
                        </label>
                        <label>
                          {t.modelOptional}
                          <input
                            maxLength={200}
                            value={fields.model}
                            onChange={(e) => patch({ model: e.target.value })}
                          />
                        </label>
                      </>
                    ) : (
                      <label>
                        {t.serialOptional}
                        <input
                          maxLength={200}
                          value={fields.serialNumber}
                          onChange={(e) =>
                            patch({ serialNumber: e.target.value })
                          }
                        />
                      </label>
                    )}
                  </div>
                  {form.kind === "instrument" && !options.some(o=>o.active!==false) && (
                    <p className="muted">
                      {t.firstType}{" "}
                      <button type="button" onClick={() => begin("type")}>
                        {t.newType}
                      </button>
                    </p>
                  )}
                </>
              )}
            </fieldset>
            <div className="form-footer">
              <button
                className={form.kind === "retire" ? "danger" : "primary"}
                disabled={
                  busy ||
                  (form.kind === "retire" &&
                    (!fields.confirmed || !fields.reason.trim())) ||
                  (form.kind === "instrument" && !options.some(o=>o.active!==false))
                }
              >
                {busy
                  ? t.saving
                  : form.kind === "type"
                    ? t.saveType
                    : form.kind === "instrument"
                      ? t.saveInstrument
                      : t.confirmRetire}
              </button>
            </div>
          </form>
        )}
        {tab === "dashboard" && (
          <Dashboard
            session={session}
            language={language}
            blocked={blocked}
            onBusy={setTrayBusy}
            onExpired={onExpired}
            onModule={(workspace) => navigate(workspace)}
            onOpen={(workspace, id, countId) =>
              guard(() => {
                setDashboardTarget({ workspace, id, countId });
                setTab(workspace);
                setSelected(workspace === "instruments" ? id : null);
                setPage(1);
                setHistoryPage(1);
                setNotice(null);
              })
            }
          />
        )}
        {tab === "traceability" && (
          <TraceabilityWorkspace
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "consumables" && (
          <ConsumablesWorkspace
            key={trayReset}
            openCountId={
              dashboardTarget?.workspace === "consumables"
                ? dashboardTarget.countId
                : undefined
            }
            openId={
              dashboardTarget?.workspace === "consumables"
                ? dashboardTarget.id
                : undefined
            }
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onRecall={(id) =>
              guard(() => {
                setDashboardTarget({ workspace: "recalls", id });
                setTab("recalls");
                setSelected(null);
              })
            }
            onBusy={setTrayBusy}
          />
        )}
        {tab === "reports" && (
          <ReportsHub
            key={`${trayReset}:${session.tenantId}:${session.facilityId}:${session.actorId}`}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onBusy={setTrayBusy}
            onOpenLot={(id) =>
              guard(() => {
                setDashboardTarget({ workspace: "consumables", id });
                setTab("consumables");
                setSelected(null);
                setPage(1);
                setNotice(null);
              })
            }
          />
        )}
        {tab === "performance" && (
          <PerformanceWorkspace
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onBusy={setTrayBusy}
            onOpen={(workspace, id) =>
              guard(() => {
                setDashboardTarget({ workspace, id });
                setTab(workspace);
                setSelected(null);
                setPage(1);
                setHistoryPage(1);
                setNotice(null);
              })
            }
          />
        )}
        {tab === "equipment" && (
          <EquipmentWorkspace
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onBusy={setTrayBusy}
            onDirty={setTrayDirty}
            onRecall={(id) =>
              guard(() => {
                setDashboardTarget({ workspace: "recalls", id });
                setTab("recalls");
                setSelected(null);
                setHistoryPage(1);
                setPage(1);
                setNotice(null);
              })
            }
          />
        )}
        {tab === "procedures" && (
          <ProcedureWorkspace
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onBusy={setTrayBusy}
            onDirty={setTrayDirty}
          />
        )}
        {tab === "loaners" && (
          <LoanerWorkspace
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onBusy={setTrayBusy}
            onDirty={setTrayDirty}
            initialRecordId={loanerTarget}
            onProcessing={(id) =>
              guard(() => {
                setSelected(null);
                setDashboardTarget({ workspace: "processing", id });
                setTab("processing");
              })
            }
            onInstrument={(id) =>
              guard(() => {
                setSelected(id);
                setTab("instruments");
                setHistoryPage(1);
              })
            }
          />
        )}
        {tab === "returns" && (
          <ReturnWorkspace
            initialRecordId={
              dashboardTarget?.workspace === tab
                ? dashboardTarget.id
                : undefined
            }
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "recalls" && (
          <RecallWorkspace
            initialRecordId={
              dashboardTarget?.workspace === tab
                ? dashboardTarget.id
                : undefined
            }
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "distribution" && (
          <DistributionWorkspace initialRecordId={dashboardTarget?.workspace===tab?dashboardTarget.id:undefined}
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "reviews" && (
          <ReviewWorkspace
            initialRecordId={
              dashboardTarget?.workspace === tab
                ? dashboardTarget.id
                : undefined
            }
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "cycles" && (
          <CycleWorkspace initialRecordId={dashboardTarget?.workspace===tab?dashboardTarget.id:undefined}
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "packaging" && (
          <PackagingWorkspace onNext={next}
            initialRecordId={
              dashboardTarget?.workspace === tab
                ? dashboardTarget.id
                : undefined
            }
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "processing" && (
          <ProcessingWorkspace
            initialRecordId={
              dashboardTarget?.workspace === tab
                ? dashboardTarget.id
                : undefined
            }
            key={trayReset}
            session={session}
            language={language}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {tab === "trays" && (
          <TrayWorkspace onNext={next}
            initialRecordId={
              dashboardTarget?.workspace === tab
                ? dashboardTarget.id
                : undefined
            }
            key={trayReset}
            session={session}
            language={language}
            t={t}
            blocked={blocked}
            onExpired={onExpired}
            onDirty={setTrayDirty}
            onBusy={setTrayBusy}
          />
        )}
        {loading && (
          <p className="loading" role="status">
            {t.loading}
          </p>
        )}
        {!loading && selected && detail && (
          <>
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <span
                    className={
                      "badge " + (detail.state === "retired" ? "retired" : "")
                    }
                  >
                    {detail.state === "maintenance"
                      ? maintenanceLabels(language).hold
                      : detail.state === "retired"
                        ? t.retired
                        : t.recorded}
                  </span>
                  <h2>{name(detail.instrumentTypeId)}</h2>
 {options.filter(o=>o.id===detail.instrumentTypeId).map(o=><Catalogue key={o.id} item={o} session={session} saved={()=>setNonce(n=>n+1)}/>)}
 {detail.state==="registered"&&!detail.incidentHold&&!detail.recall&&<button disabled={blocked} onClick={()=>detail.activeAssembly?next("trays",detail.activeAssembly.assemblyId):next("processing",detail.processingHold?.episodeId)}>Next action · {detail.activeAssembly?t.trays:dashboardLabels(language).cleaning}</button>}
                </div>
                {session.canWrite && detail.state === "registered" && (
                  <button
                    disabled={
                      busy ||
                      !!form ||
                      !!detail.activeAssembly ||
                      !!detail.processingHold
                    }
                    onClick={() => begin("retire")}
                  >
                    {t.retire}
                  </button>
                )}
              </div>
              <dl className="details">
                <div>
                  <dt>{t.code}</dt>
                  <dd>{detail.code}</dd>
                </div>
                <div>
                  <dt>{t.serial}</dt>
                  <dd>{detail.serialNumber || "—"}</dd>
                </div>
                <div>
                  <dt>{t.registeredOn}</dt>
                  <dd>{date(detail.createdAt)}</dd>
                </div>
                <div>
                  <dt>{t.updatedOn}</dt>
                  <dd>{date(detail.updatedAt)}</dd>
                </div>
                {detail.processingHold && (
                  <div>
                    <dt>{processingLabels(language).held}</dt>
                    <dd>{detail.processingHold.episodeCode}</dd>
                  </div>
                )}
                {detail.activeAssembly && (
                  <div>
                    <dt>{t.assignment}</dt>
                    <dd>{detail.activeAssembly.assemblyCode}</dd>
                  </div>
                )}
                {detail.retiredAt && (
                  <>
                    <div>
                      <dt>{t.retiredOn}</dt>
                      <dd>{date(detail.retiredAt)}</dd>
                    </div>
                    <div>
                      <dt>{t.retireReason}</dt>
                      <dd>{detail.retirementReason}</dd>
                    </div>
                  </>
                )}
              </dl>
            </section>
            <section className="panel">
              <h2>{scanLabels(language).title}</h2>
              <InstrumentLabel
                instrument={detail}
                language={language}
                disabled={busy || dirty}
              />
            </section>
            {detail.externalOwnership && (
              <section className="panel">
                <h2>{loanerLabels(language).owner}</h2>
                <p>
                  {detail.externalOwnership.supplier} ·{" "}
                  {detail.externalOwnership.supplierReference} ·{" "}
                  {detail.externalOwnership.loanerCode}
                </p>
                <p>
                  {detail.loanerStatus
                    ? loanerLabels(language)[detail.loanerStatus]
                    : loanerLabels(language).unavailable}
                </p>
                <button
                  disabled={busy || dirty}
                  onClick={() =>
                    guard(() => {
                      setLoanerTarget(detail.externalOwnership!.loanerId);
                      setSelected(null);
                      setTab("loaners");
                    })
                  }
                >
                  {loanerLabels(language).openReceipt}
                </button>
              </section>
            )}
            <MaintenancePanel
              key={detail.id + ":" + trayReset}
              instrument={detail}
              session={session}
              language={language}
              blocked={blocked || saving || !!form}
              onDirty={setTrayDirty}
              onBusy={setTrayBusy}
              onSaved={() => setNonce((n) => n + 1)}
              onExpired={onExpired}
            />
            <section className="panel history">
              <h2>{t.history}</h2>
              {history?.items.length ? (
                <ol>
                  {history.items.map((event) => (
                    <li key={event.id}>
                      <span className="timeline-dot" />
                      <div>
                        <strong>
                          {maintenanceEvent(event.action, language) ??
                            (event.action === "instrument-retired"
                              ? t.instrumentRetired
                              : event.action === "type-created"
                                ? t.typeCreated
                                : t.instrumentRegistered)}
                        </strong>
                        <time dateTime={event.at}>{date(event.at)}</time>
                        <small>
                          {session.actors?.[event.actorId] === "operator"
                            ? t.operator
                            : session.actors?.[event.actorId] === "viewer"
                              ? t.viewer
                              : event.actorId}
                        </small>
                        {event.reason && <p>{event.reason}</p>}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted">{t.noHistory}</p>
              )}
              {history &&
                pagination(historyPage, history.hasMore, setHistoryPage)}
            </section>
          </>
        )}
        {!loading && !selected && (types || instruments) && (
          <section className="panel list-panel">
            <div className="list-toolbar">
              <h2>{tab === "types" ? t.types : t.instruments}</h2>
              <label className="filter">
                {t.filter}
                <input
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
            </div>
            {(
              tab === "types" ? types?.items.length : instruments?.items.length
            ) ? (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>{t.code}</th>
                      <th>{tab === "types" ? t.name : t.type}</th>
                      <th>{tab === "types" ? t.manufacturer : t.status}</th>
                      <th>{tab === "types" ? t.model : t.actions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tab === "types"
                      ? shownTypes.map((i) => (
                          <tr key={i.id}>
                            <td className="code">{i.code}</td>
                            <td>{i.name} <Catalogue item={i} session={session} saved={()=>setNonce(n=>n+1)}/></td>
                            <td>{i.manufacturer || "—"}</td>
                            <td>{i.model || "—"}</td>
                          </tr>
                        ))
                      : shownInstruments.map((i) => (
                          <tr key={i.id}>
                            <td className="code">{i.code}</td>
                            <td>
                              {name(i.instrumentTypeId)}
                              {i.serialNumber && (
                                <small className="serial">
                                  {i.serialNumber}
                                </small>
                              )}
                            </td>
                            <td>
                              <span
                                className={
                                  "badge " +
                                  (i.state === "retired" ? "retired" : "")
                                }
                              >
                                {i.state === "maintenance"
                                  ? maintenanceLabels(language).hold
                                  : i.state === "retired"
                                    ? t.retired
                                    : t.recorded}
                              </span>
                            </td>
                            <td>
                              <button
                                className="text-button"
                                disabled={busy}
                                onClick={() =>
                                  guard(() => {
                                    setSelected(i.id);
                                    setHistoryPage(1);
                                    setNotice(null);
                                  })
                                }
                              >
                                {t.details} →
                              </button>
                            </td>
                          </tr>
                        ))}
                  </tbody>
                </table>
                {!(tab === "types"
                  ? shownTypes.length
                  : shownInstruments.length) && (
                  <p className="empty-filter">{t.noMatches}</p>
                )}
              </div>
            ) : (
              <div className="empty">
                <span aria-hidden="true">◇</span>
                <h3>{tab === "types" ? t.noTypes : t.noInstruments}</h3>
                <p>{tab === "types" ? t.firstType : t.firstInstrument}</p>
                {session.canWrite && !form && (
                  <button
                    className="primary"
                    onClick={() =>
                      begin(tab === "types" ? "type" : "instrument")
                    }
                  >
                    {tab === "types" ? t.newType : t.newInstrument}
                  </button>
                )}
              </div>
            )}
            {pagination(
              page,
              (tab === "types" ? types : instruments)?.hasMore ?? false,
              setPage,
            )}
          </section>
        )}
        <footer className="content-footer">
          <span>Ruby · Sterile Processing</span>
          <span>
            {browserAuthentication ? browserAuthText[language].banner : t.demo}
          </span>
        </footer>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
