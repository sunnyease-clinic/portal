import { FormEvent, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./lib/api";
import { DEMO_PATIENT, DEMO_RULES } from "./lib/demo";
import {
  cleanSourceOrg,
  filterPointsByMonths,
  formatDoctorLabel,
  formatDryWeightValue,
  formatShortDate,
  formatSlashDate,
  getMetricDescription,
  getTarget,
  METRIC_GROUPS,
  pointsForMetric,
  statusFor,
  trendLabel,
  type Metric,
} from "./lib/clinical";
import PrintSummary from "./components/PrintSummary";
import type {
  ActiveMedication,
  ClinicalRule,
  DashboardResponse,
  DryWeightPoint,
  PatientDashboard,
  ShareDashboardResponse,
  ShareSummary,
  UpcomingAppointment,
} from "./lib/types";

type Mode = "loading" | "login" | "share-verify" | "dashboard" | "share-dashboard" | "demo";
type TimeWindowMonths = 3 | 6 | 12;

const officialLineUrl = (import.meta.env.VITE_OFFICIAL_LINE_URL as string | undefined) || "https://sunnyease.tw/line";
const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
const TrendChart = lazy(() => import("./components/TrendChart"));
const ReportMarkdown = lazy(() => import("./components/ReportMarkdown"));

function App() {
  const demoMode = window.location.pathname === "/demo" || window.location.pathname.startsWith("/demo/");
  const shareId = new URLSearchParams(window.location.search).get("share");
  const [mode, setMode] = useState<Mode>(demoMode ? "demo" : shareId ? "share-verify" : "loading");
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [shareDashboard, setShareDashboard] = useState<ShareDashboardResponse | null>(null);
  const [selectedPatient, setSelectedPatient] = useState(0);
  const [dark, setDark] = useState(() => localStorage.getItem("portal-theme") !== "light");
  const [largeFont, setLargeFont] = useState(() => localStorage.getItem("portal-font-scale") === "large");

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("portal-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    document.documentElement.dataset.font = largeFont ? "large" : "normal";
    localStorage.setItem("portal-font-scale", largeFont ? "large" : "normal");
  }, [largeFont]);

  useEffect(() => {
    if (shareId || demoMode) return;
    api.dashboard()
      .then((payload) => {
        setDashboard(payload);
        setMode("dashboard");
      })
      .catch(() => setMode("login"));
  }, [demoMode, shareId]);

  async function handleLogout() {
    await api.logout().catch(() => undefined);
    setDashboard(null);
    setShareDashboard(null);
    setMode(shareId ? "share-verify" : "login");
  }

  if (mode === "loading") return <LoadingScreen />;

  if (mode === "demo") {
    return (
      <DashboardShell
        dark={dark}
        largeFont={largeFont}
        onTheme={() => setDark((value) => !value)}
        onFontToggle={() => setLargeFont((value) => !value)}
        onLogout={() => window.location.assign("/")}
        demoMode
      >
        <div className="demo-banner" role="status">公開展示頁面・內容皆為合成展示資料，不含任何真實病人資訊。</div>
        <PatientView patient={DEMO_PATIENT} rules={DEMO_RULES} demoMode />
      </DashboardShell>
    );
  }

  if (mode === "login") {
    return (
      <PublicShell dark={dark} onTheme={() => setDark((value) => !value)}>
        <LoginCard
          onSuccess={async () => {
            const payload = await api.dashboard();
            setDashboard(payload);
            setMode("dashboard");
          }}
        />
      </PublicShell>
    );
  }

  if (mode === "share-verify" && shareId) {
    return (
      <PublicShell dark={dark} onTheme={() => setDark((value) => !value)}>
        <ShareVerifyCard
          shareId={shareId}
          onSuccess={async () => {
            const payload = await api.shareDashboard();
            setShareDashboard(payload);
            setMode("share-dashboard");
          }}
        />
      </PublicShell>
    );
  }

  if (mode === "share-dashboard" && shareDashboard) {
    const patient = shareDashboard.patients[selectedPatient] ?? shareDashboard.patients[0];
    return (
      <DashboardShell
        dark={dark}
        largeFont={largeFont}
        onTheme={() => setDark((value) => !value)}
        onFontToggle={() => setLargeFont((value) => !value)}
        onLogout={handleLogout}
        shareMode
      >
        <div className="share-toolbar">
          {shareDashboard.patients.length > 1 ? (
            <>
              <label htmlFor="patient-select">選擇病患</label>
              <select
                id="patient-select"
                value={selectedPatient}
                onChange={(event) => setSelectedPatient(Number(event.target.value))}
              >
                {shareDashboard.patients.map((item, index) => (
                  <option value={index} key={`${item.display_name}-${index}`}>{item.display_name || `病患 ${index + 1}`}</option>
                ))}
              </select>
            </>
          ) : (
            <span className="share-toolbar-title">外院醫師檢視摘要</span>
          )}
          <span className="expiry-pill">有效至 {formatDateTime(shareDashboard.expires_at)}</span>
        </div>
        <PatientView patient={patient} rules={shareDashboard.rules} shareMode />
      </DashboardShell>
    );
  }

  if (dashboard) {
    return (
      <DashboardShell
        dark={dark}
        largeFont={largeFont}
        onTheme={() => setDark((value) => !value)}
        onFontToggle={() => setLargeFont((value) => !value)}
        onLogout={handleLogout}
      >
        <PatientView patient={dashboard.patient} rules={dashboard.rules} />
      </DashboardShell>
    );
  }

  return <LoadingScreen />;
}

function PublicShell({ children, dark, onTheme }: { children: ReactNode; dark: boolean; onTheme: () => void }) {
  return (
    <main className="public-page">
      <button className="theme-button floating" onClick={onTheme} aria-label={dark ? "切換亮色模式" : "切換深色模式"}>
        {dark ? "☀" : "☾"}
      </button>
      <div className="public-brand">
        <ClinicLogo />
        <span>向怡診所</span>
      </div>
      {children}
      <p className="public-footer">您的資料經加密連線傳輸，請勿在公用裝置儲存密碼。</p>
    </main>
  );
}

function LoginCard({ onSuccess }: { onSuccess: () => Promise<void> }) {
  const [nationalId, setNationalId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileRevision, setTurnstileRevision] = useState(0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.login(nationalId, password, turnstileToken || undefined);
      await onSuccess();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "登入失敗，請稍後再試。");
      setTurnstileToken("");
      setTurnstileRevision((revision) => revision + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="login-title">
      <div className="auth-icon">個人健康趨勢儀表板</div>
      <h1 id="login-title">登入您的健康報告</h1>
      <p className="auth-intro">預設密碼為手機末四碼；若已設定個人密碼，請使用個人密碼登入。</p>
      <form onSubmit={submit}>
        <label>
          身分證字號
          <input
            value={nationalId}
            onChange={(event) => setNationalId(event.target.value.toUpperCase())}
            autoComplete="username"
            inputMode="text"
            maxLength={10}
            placeholder="例如 A123456789"
            required
          />
        </label>
        <label>
          密碼
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            placeholder="預設為手機末四碼"
            required
          />
        </label>
        {error && <div className="form-error" role="alert">{error}</div>}
        {turnstileSiteKey && <Turnstile key={turnstileRevision} siteKey={turnstileSiteKey} onToken={setTurnstileToken} />}
        <button className="primary-button" disabled={busy || (Boolean(turnstileSiteKey) && !turnstileToken)}>{busy ? "安全驗證中…" : "登入並查看報告"}</button>
      </form>
      <div className="auth-help">
        <span>忘記密碼？</span>
        {officialLineUrl ? (
          <a href={officialLineUrl} target="_blank" rel="noreferrer">聯絡診所官方 LINE</a>
        ) : (
          <strong>請聯絡診所官方 LINE</strong>
        )}
      </div>
    </section>
  );
}

function ShareVerifyCard({ shareId, onSuccess }: { shareId: string; onSuccess: () => Promise<void> }) {
  const [birthYear, setBirthYear] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileRevision, setTurnstileRevision] = useState(0);
  const onSuccessRef = useRef(onSuccess);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
  }, [onSuccess]);

  useEffect(() => {
    let cancelled = false;
    api.verifyShare(shareId, "")
      .then(async (result) => {
        if (cancelled) return;
        if (result.ok) await onSuccessRef.current();
      })
      .catch((reason) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "連結無效或已過期。");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => { cancelled = true; };
  }, [shareId]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.verifyShare(shareId, birthYear, turnstileToken || undefined);
      await onSuccess();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "驗證失敗，請稍後再試。");
      setTurnstileToken("");
      setTurnstileRevision((revision) => revision + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth-card" aria-labelledby="share-title">
      <div className="auth-icon">外院回診 / 交班檢視</div>
      <h1 id="share-title">安全驗證</h1>
      <p className="auth-intro">請輸入名單中任一病患的出生年份。民國或西元皆可。</p>
      <form onSubmit={submit}>
        <label>
          出生年份
          <input
            value={birthYear}
            onChange={(event) => setBirthYear(event.target.value.replace(/\D/g, ""))}
            inputMode="numeric"
            placeholder="例如 54 或 1965"
            required
          />
        </label>
        {error && <div className="form-error" role="alert">{error}</div>}
        {turnstileSiteKey && <Turnstile key={turnstileRevision} siteKey={turnstileSiteKey} onToken={setTurnstileToken} />}
        <button className="primary-button" disabled={busy || (Boolean(turnstileSiteKey) && !turnstileToken)}>{busy ? "驗證中…" : "驗證並開啟"}</button>
      </form>
    </section>
  );
}

function DashboardShell({
  children,
  dark,
  largeFont,
  onTheme,
  onFontToggle,
  onLogout,
  shareMode = false,
  demoMode = false,
}: {
  children: ReactNode;
  dark: boolean;
  largeFont: boolean;
  onTheme: () => void;
  onFontToggle: () => void;
  onLogout: () => void;
  shareMode?: boolean;
  demoMode?: boolean;
}) {
  return (
    <main className="dashboard-page">
      <header className="topbar">
        <div className="topbar-brand">
          <ClinicLogo compact />
          <span>個人健康趨勢儀表板</span>
        </div>
        <div className="topbar-actions">
          <button
            className={`secondary-button font-toggle${largeFont ? " active" : ""}`}
            onClick={onFontToggle}
            aria-pressed={largeFont}
            title="切換標準或大字體"
          >
            {largeFont ? "標準字" : "A+ 大字"}
          </button>
          <button
            className="secondary-button print-button"
            onClick={() => window.print()}
            title="列印或存成 PDF 帶去外院看診"
          >
            列印摘要
          </button>
          <button className="theme-button" onClick={onTheme} aria-label={dark ? "切換亮色模式" : "切換深色模式"}>{dark ? "☀" : "☾"}</button>
          <button className="secondary-button" onClick={onLogout}>{demoMode ? "回登入頁" : shareMode ? "結束檢視" : "登出"}</button>
        </div>
      </header>
      <div className="dashboard-content">{children}</div>
    </main>
  );
}

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: Record<string, unknown>) => string;
      remove: (widgetId: string) => void;
    };
  }
}

function Turnstile({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!container) return;
    let widgetId = "";
    let cancelled = false;
    const render = () => {
      if (cancelled || !window.turnstile || widgetId) return;
      widgetId = window.turnstile.render(container, {
        sitekey: siteKey,
        callback: (token: string) => onToken(token),
        "expired-callback": () => onToken(""),
        theme: "auto",
        language: "zh-tw",
      });
    };
    const existing = document.querySelector<HTMLScriptElement>('script[data-portal-turnstile="true"]');
    if (existing) {
      if (window.turnstile) render(); else existing.addEventListener("load", render, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      script.dataset.portalTurnstile = "true";
      script.addEventListener("load", render, { once: true });
      document.head.appendChild(script);
    }
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [container, onToken, siteKey]);

  return <div className="turnstile-wrap" ref={setContainer} aria-label="安全驗證" />;
}

function PatientView({ patient, rules, shareMode = false, demoMode = false }: {
  patient: PatientDashboard;
  rules: ClinicalRule[];
  shareMode?: boolean;
  demoMode?: boolean;
}) {
  const [windowMonths, setWindowMonths] = useState<TimeWindowMonths>(12);
  const reports = patient.historical_reports ?? [];
  const latestReport = shareMode ? null : (reports[0] ?? null);
  const bottomReports = shareMode ? reports : reports.slice(1);
  const appointments = shareMode ? [] : (patient.upcoming_appointments ?? []);
  const medications = patient.active_medications ?? [];
  const shareSummary = shareMode ? (patient.share_summary ?? null) : null;
  const hasShareSummary = Boolean(
    shareSummary &&
      (shareSummary.note.trim() ||
        shareSummary.dry_weight_history.length > 0 ||
        shareSummary.active_problems.length > 0),
  );

  const summary = useMemo(() => {
    let withinCount = 0;
    const attention: Array<{
      key: string;
      label: string;
      status: "偏高" | "偏低";
      value: number;
      unit: string;
      date: string;
    }> = [];
    for (const group of METRIC_GROUPS) {
      for (const metric of group.metrics) {
        const pts = pointsForMetric(patient.trend_data, metric.key);
        if (!pts.length) continue;
        const latest = pts.at(-1)!;
        const status = statusFor(latest.value, getTarget(metric, rules));
        if (status === "達標") {
          withinCount += 1;
        } else {
          attention.push({
            key: metric.key,
            label: metric.label.split(" ")[0],
            status,
            value: latest.value,
            unit: metric.unit,
            date: latest.date,
          });
        }
      }
    }
    return {
      totalCount: withinCount + attention.length,
      withinCount,
      attention,
    };
  }, [patient.trend_data, rules]);

  return (
    <>
      <div className="screen-only">
      <section className="welcome-block">
        <div>
          <span className="eyebrow">{demoMode ? "公開展示" : shareMode ? "外院醫師檢視摘要" : "個人報告"}</span>
          <h1>{patient.display_name ? `${patient.display_name}${shareMode ? " 透析摘要" : "您好"}` : shareMode ? "透析病患摘要" : "您好"}</h1>
          <p>
            {shareMode
              ? "供外院回診或交班醫師參考之近期透析檢驗趨勢、常規用藥與臨床備註。"
              : "為您整理最近的檢驗趨勢、衛教重點與就醫參考資訊；數值或用藥調整請依醫師指示為準。"}
          </p>
        </div>
        {patient.last_updated && <span className="update-pill">資料更新 {formatDateTime(patient.last_updated)}</span>}
      </section>

      {summary.totalCount > 0 && (
        <section className="overview-summary" aria-label="本次檢驗重點總覽">
          <div className="overview-headline">
            <div className="overview-counts">
              <span className="summary-pill summary-good">✓ 達標 {summary.withinCount} 項</span>
              {summary.attention.length > 0 ? (
                <span className="summary-pill summary-attention">需留意 {summary.attention.length} 項</span>
              ) : (
                <span className="summary-pill summary-good">目前項目均在建議範圍內</span>
              )}
            </div>
            <div className="overview-jumps">
              {shareMode && hasShareSummary && (
                <a href="#share-summary" className="jump-link">外院回診摘要</a>
              )}
              {latestReport && <a href="#latest-report" className="jump-link">最新衛教報告</a>}
              {appointments.length > 0 && (
                <a href="#appointments-section" className="jump-link">外院預約 ({appointments.length})</a>
              )}
              {medications.length > 0 && (
                <a href="#medications-section" className="jump-link">目前用藥 ({medications.length})</a>
              )}
              {shareMode && bottomReports.length > 0 && (
                <a href="#reports-section" className="jump-link">歷次衛教 ({bottomReports.length})</a>
              )}
              {officialLineUrl && (
                <a href={officialLineUrl} target="_blank" rel="noreferrer" className="jump-link line-link">
                  聯絡診所 LINE
                </a>
              )}
            </div>
          </div>

          {summary.attention.length > 0 && (
            <div className="attention-chips">
              <span className="attention-caption">點選項目可直接跳至圖表：</span>
              {summary.attention.map((item) => (
                <a key={item.key} href={`#metric-${item.key}`} className={`attention-chip chip-${item.status}`}>
                  <strong>{item.label}</strong>
                  <span>
                    {item.value.toFixed(1)} {item.unit}（{item.status === "偏高" ? "↑ 偏高" : "↓ 偏低"}）
                  </span>
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      {shareMode && hasShareSummary && shareSummary && (
        <ShareSummarySection summary={shareSummary} />
      )}

      {!shareMode && latestReport && (
        <section id="latest-report" className="health-section featured-report-section" aria-label="最新一期衛教報告">
          <div className="section-heading">
            <span className="section-number">新</span>
            <div>
              <h2>最新醫師衛教說明（{latestReport.report_month}）</h2>
              <p>醫療團隊依近期檢驗為您整理的生活與飲食照護重點</p>
            </div>
          </div>
          <div className="featured-report-card">
            <div className="markdown-body">
              <Suspense fallback={<p>報告載入中…</p>}>
                <ReportMarkdown content={latestReport.final_output || "本月無報告內容"} />
              </Suspense>
            </div>
          </div>
        </section>
      )}

      <div className="trend-toolbar">
        <span className="trend-toolbar-label">檢驗趨勢時間範圍</span>
        <div className="time-window-group" role="group" aria-label="檢驗趨勢時間範圍">
          {([
            { value: 3, label: "近 3 個月" },
            { value: 6, label: "近 6 個月" },
            { value: 12, label: "近 1 年" },
          ] as const).map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`window-button${windowMonths === opt.value ? " active" : ""}`}
              aria-pressed={windowMonths === opt.value}
              onClick={() => setWindowMonths(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {METRIC_GROUPS.map((group, index) => (
        <section className={`health-section section-${group.id}`} key={group.id}>
          <div className="section-heading">
            <span className="section-number">{String(index + 1).padStart(2, "0")}</span>
            <div>
              <h2>{group.title}</h2>
              <p>{group.description}</p>
            </div>
          </div>
          <div className="metric-grid">
            {group.metrics.map((metric) => (
              <MetricCard
                key={metric.key}
                metric={metric}
                patient={patient}
                rules={rules}
                windowMonths={windowMonths}
              />
            ))}
          </div>
        </section>
      ))}

      {!shareMode && <AppointmentsSection appointments={appointments} />}
      <MedicationsSection medications={medications} />
      <ReportSection reports={bottomReports} hasFeaturedReport={Boolean(latestReport)} shareMode={shareMode} />
      {!shareMode && !demoMode && !patient.is_demo && <PasswordPanel />}
      <footer className="dashboard-footer">此儀表板供個人照護參考，治療與飲食調整請依醫師指示。</footer>
      </div>
      <PrintSummary
        patient={patient}
        rules={rules}
        windowMonths={windowMonths}
        updatedLabel={patient.last_updated ? formatDateTime(patient.last_updated) : ""}
        shareMode={shareMode}
      />
    </>
  );
}

function MetricCard({
  metric,
  patient,
  rules,
  windowMonths,
}: {
  metric: Metric;
  patient: PatientDashboard;
  rules: ClinicalRule[];
  windowMonths: TimeWindowMonths;
}) {
  const allPoints = useMemo(() => pointsForMetric(patient.trend_data, metric.key), [patient.trend_data, metric.key]);
  const points = useMemo(() => filterPointsByMonths(allPoints, windowMonths), [allPoints, windowMonths]);
  const target = getTarget(metric, rules);
  if (!points.length) return null;
  const latestPoint = points.at(-1)!;
  const latest = latestPoint.value;
  const status = statusFor(latest, target);
  const description = getMetricDescription(metric, rules);
  const values = points.map((point) => point.value);
  const finiteTarget = target.filter((value): value is number => value !== null);
  const min = Math.min(...values, ...finiteTarget);
  const max = Math.max(...values, ...finiteTarget);
  const padding = Math.max((max - min) * 0.3, 1);

  return (
    <article
      id={`metric-${metric.key}`}
      className={`metric-card status-card-${status}`}
    >
      <div className="metric-topline">
        <div>
          <h3>{metric.label}</h3>
          <span className="metric-unit">{metric.unit}</span>
          <p className="metric-desc">{description}</p>
        </div>
        <span className={`status status-${status}`}>{status === "達標" ? "✓ 達標" : status === "偏高" ? "↑ 偏高" : "↓ 偏低"}</span>
      </div>
      <div className="latest-row">
        <strong>{latest.toFixed(1)}</strong>
        <span className="latest-delta">{trendLabel(points)}</span>
        <span className="latest-date-badge">{formatShortDate(latestPoint.date)} 抽血</span>
      </div>
      <div className="chart-wrap" aria-label={`${metric.label}趨勢圖`}>
        <Suspense fallback={<div className="chart-loading">趨勢圖載入中…</div>}>
          <TrendChart points={points} target={target} metric={metric} min={min} max={max} padding={padding} />
        </Suspense>
      </div>
      <p className="target-label"><span>建議區間</span><strong>{formatTarget(metric, target)}{metric.targetHint ? "" : metric.unit ? ` ${metric.unit}` : ""}</strong></p>
    </article>
  );
}

function AppointmentsSection({ appointments }: { appointments: UpcomingAppointment[] }) {
  if (!appointments.length) return null;
  return (
    <section id="appointments-section" className="health-section appointments-section" aria-label="未來外院門診預約">
      <div className="section-heading">
        <span className="section-number">診</span>
        <div>
          <h2>近期外院門診預約</h2>
          <p>整理您接下來 90 天內的外院預約資訊，方便家人陪診確認</p>
        </div>
      </div>
      <div className="care-grid">
        {appointments.map((appt, index) => (
          <article className="care-card" key={`${appt.appt_date}-${appt.hospital_name}-${index}`}>
            <div className="care-card-top">
              <strong>{appt.appt_date}</strong>
              {appt.appt_seq && <span className="care-badge">{appt.appt_seq} 號</span>}
            </div>
            <h3>{appt.hospital_name}</h3>
            <p className="care-meta">
              {[appt.dept_name, formatDoctorLabel(appt.doctor_name)].filter(Boolean).join(" · ") || "一般門診"}
            </p>
            {(appt.time_slot || appt.room) && (
              <p className="care-submeta">{[appt.time_slot, appt.room].filter(Boolean).join(" / ")}</p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function MedicationsSection({ medications }: { medications: ActiveMedication[] }) {
  if (!medications.length) return null;
  return (
    <section id="medications-section" className="health-section medications-section" aria-label="目前常規用藥清單">
      <div className="section-heading">
        <span className="section-number">藥</span>
        <div>
          <h2>目前常規用藥參考清單</h2>
          <p>外院看診或急診時，可直接出示本清單供醫師了解您的常用藥物</p>
        </div>
      </div>
      <p className="med-disclaimer">僅供跨院就醫參考，實際服藥劑量與停續藥請依醫師最新指示為準。</p>
      <div className="med-list">
        {medications.map((med, index) => (
          <div className="med-row" key={`${med.drug_name}-${med.brand_name || ""}-${index}`}>
            <div className="med-name-block">
              <strong>{med.brand_name || med.drug_name}</strong>
              {med.brand_name && med.drug_name && med.brand_name !== med.drug_name && (
                <span>{med.drug_name}</span>
              )}
            </div>
            <div className="med-detail-block">
              {med.frequency && <span className="care-badge">{med.frequency}</span>}
              <small>
                {[med.prescribed_date, cleanSourceOrg(med.source_org)].filter(Boolean).join(" · ")}
              </small>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function DryWeightChain({ items }: { items: DryWeightPoint[] }) {
  if (!items.length) return null;
  if (items.length === 1) {
    const only = items[0];
    return (
      <div className="dry-weight-chain">
        <strong className="dry-weight-latest">
          {formatDryWeightValue(only.dry_weight)} kg ({formatSlashDate(only.date)} 起)
        </strong>
      </div>
    );
  }
  const lastIdx = items.length - 1;
  return (
    <div className="dry-weight-chain">
      {items.map((item, idx) => {
        const isLast = idx === lastIdx;
        const formattedWeight = formatDryWeightValue(item.dry_weight);
        const formattedDate = formatSlashDate(item.date);
        return (
          <span key={`${item.date}-${idx}`} className="dry-weight-step">
            {idx > 0 && <span className="dry-weight-arrow" aria-hidden="true"> → </span>}
            {isLast ? (
              <strong className="dry-weight-latest">
                {formattedWeight} kg ({formattedDate})
              </strong>
            ) : (
              <span>
                {formattedWeight} ({formattedDate})
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

function ShareSummarySection({ summary }: { summary: ShareSummary }) {
  const hasNote = summary.note.trim().length > 0;
  const hasDryWeight = summary.dry_weight_history.length > 0;
  const hasProblems = summary.active_problems.length > 0;
  if (!hasNote && !hasDryWeight && !hasProblems) return null;

  return (
    <section id="share-summary" className="health-section share-summary-section" aria-label="外院回診摘要">
      <div className="section-heading">
        <span className="section-number">診</span>
        <div>
          <h2>外院回診摘要</h2>
          <p>向怡診所整理之回診溝通備註、近期乾體重變化與現行問題清單</p>
        </div>
      </div>
      <div className="share-summary-card">
        {hasNote && (
          <div className="share-summary-item">
            <h3>給外院醫師備註</h3>
            <p className="share-note-block">{summary.note}</p>
          </div>
        )}
        {hasDryWeight && (
          <div className="share-summary-item">
            <h3>近期乾體重調整紀錄</h3>
            <DryWeightChain items={summary.dry_weight_history} />
          </div>
        )}
        {hasProblems && (
          <div className="share-summary-item">
            <h3>Active Problems</h3>
            <ul className="problem-list">
              {summary.active_problems.map((problem, index) => (
                <li key={`${problem}-${index}`}>{problem}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function ReportSection({
  reports,
  hasFeaturedReport,
  shareMode = false,
}: {
  reports: PatientDashboard["historical_reports"];
  hasFeaturedReport: boolean;
  shareMode?: boolean;
}) {
  if (!reports?.length) return null;
  return (
    <section id="reports-section" className="health-section reports-section">
      <div className="section-heading">
        <span className="section-number">報</span>
        <div>
          <h2>{shareMode ? "病友歷次衛教紀錄（參考）" : hasFeaturedReport ? "過往歷史衛教報告" : "歷史衛教報告"}</h2>
          <p>{shareMode ? "依月份收合提供病友端衛教紀錄，需要時可展開查閱" : "展開月份即可回顧過往的追蹤說明"}</p>
        </div>
      </div>
      <div className="report-list">
        {reports.map((report) => (
          <details key={report.report_month}>
            <summary>{report.report_month}</summary>
            <div className="markdown-body">
              <Suspense fallback={<p>報告載入中…</p>}>
                <ReportMarkdown content={report.final_output || "本月無報告內容"} />
              </Suspense>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function PasswordPanel() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (newPassword.length < 6) return setMessage("新密碼至少需要 6 碼。");
    if (newPassword !== confirmPassword) return setMessage("兩次輸入的新密碼不一致。");
    setBusy(true);
    setMessage("");
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("密碼已更新。下次請使用新密碼登入。");
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "密碼更新失敗。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="password-panel">
      <summary>帳號與密碼設定 <span>選用</span></summary>
      <div className="password-content">
        <div>
          <h3>設定個人密碼</h3>
          <p>若不想更改，您可以繼續使用手機末四碼。設定個人密碼後，下次請改用新密碼登入。</p>
        </div>
        <form onSubmit={submit}>
          <label>目前密碼<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required /></label>
          <label>新密碼<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={6} required /></label>
          <label>再次輸入新密碼<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={6} required /></label>
          {message && <div className="form-message" role="status">{message}</div>}
          <button className="primary-button compact" disabled={busy}>{busy ? "更新中…" : "更新密碼"}</button>
        </form>
      </div>
    </details>
  );
}

function LoadingScreen() {
  return <main className="loading-screen"><ClinicLogo compact /><span>正在安全載入…</span></main>;
}

function ClinicLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`clinic-logo${compact ? " compact" : ""}`}>
      <img src="/sunnyease-logo.png" alt="向怡診所標誌" />
    </span>
  );
}

function formatTarget(metric: Metric, [low, high]: [number | null, number | null]) {
  if (metric.targetHint) return metric.targetHint;
  if (low !== null && high !== null) return `${low}–${high}`;
  if (low !== null) return `≥ ${low}`;
  if (high !== null) return `≤ ${high}`;
  return "依醫囑";
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei" }).format(date);
}

export default App;
