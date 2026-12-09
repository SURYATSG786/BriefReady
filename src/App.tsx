import { useEffect, useMemo, useRef, useState } from "react";
import { SECTION_KEYS, type Analysis, type HealthInfo, type Item, type Status } from "./types";
import { sectionTitle, t } from "./i18n";

const ICON: Record<Status, string> = { confirmed: "✓", unclear: "?", missing: "✕" };
const LABEL: Record<Status, string> = { confirmed: "Confirmed", unclear: "Unclear", missing: "Missing" };
const NEXT_STATUS: Record<Status, Status> = { confirmed: "unclear", unclear: "missing", missing: "confirmed" };
const MAX_CHARS = 6000;

type Step = "paste" | "review" | "send";
type Tab = "brief" | "gaps" | "checklist";
type Tone = "friendly" | "formal" | "concise";

function apiFailure(lang: string, status: number): string {
  if (status === 429) return t(lang, "AI service quota or rate limit reached. Check service limits and retry.");
  if (status >= 500) return t(lang, "AI service is temporarily unavailable. Please try again.");
  return t(lang, "Request could not be completed. Check your input and retry.");
}

const STEPS: [Step, string][] = [
  ["paste", "Paste"],
  ["review", "Review"],
  ["send", "Send"],
];

function Badge({
  s,
  lang,
  onClick,
  title,
}: {
  s: Status;
  lang: string;
  onClick?: () => void;
  title?: string;
}) {
  if (onClick) {
    return (
      <button
        type="button"
        className={`badge badge-btn ${s}`}
        onClick={onClick}
        title={title || `${t(lang, "Status")}: ${t(lang, LABEL[s])}. ${t(lang, "Click to change")}`}
      >
        <span aria-hidden="true">{ICON[s]}</span> {t(lang, LABEL[s])}
      </button>
    );
  }
  return (
      <span className={`badge ${s}`}>
      <span aria-hidden="true">{ICON[s]}</span> {t(lang, LABEL[s])}
    </span>
  );
}

export default function App() {
  const [step, setStep] = useState<Step>("paste");
  const [tab, setTab] = useState<Tab>("brief");
  const [text, setText] = useState("");
  const [level, setLevel] = useState("standard");
  const [lang, setLang] = useState("en");
  const [data, setData] = useState<Analysis | null>(null);
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [statusOverrides, setStatusOverrides] = useState<Record<string, Status>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedQuestions, setSelectedQuestions] = useState<Record<string, boolean>>({});
  const [clientName, setClientName] = useState("");
  const [tone, setTone] = useState<Tone>("friendly");
  const [msg, setMsg] = useState("");
  const [draftLoading, setDraftLoading] = useState(false);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [reconcileNotice, setReconcileNotice] = useState("");
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [copied, setCopied] = useState("");
  const [showEmptySections, setShowEmptySections] = useState(false);
  const [addingSection, setAddingSection] = useState<string | null>(null);
  const [newItemText, setNewItemText] = useState("");
  const [newDeliverable, setNewDeliverable] = useState("");
  const [includeUnclearInExport, setIncludeUnclearInExport] = useState(false);

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [healthOpen, setHealthOpen] = useState(false);
  const [healthChecking, setHealthChecking] = useState(false);

  const [assistantQuestion, setAssistantQuestion] = useState("");
  const [assistantAnswer, setAssistantAnswer] = useState<{
    question: string;
    explanation: string;
    visual: { labels: string[]; alt: string };
    model: string;
    warning?: string;
  } | null>(null);
  const [assistantHistory, setAssistantHistory] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [assistantLoading, setAssistantLoading] = useState(false);
  const [assistantError, setAssistantError] = useState("");

  const top = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLElement>(null);


  async function refreshHealth() {
    setHealthChecking(true);
    try {
      const r = await fetch("/api/health");
      if (r.ok) {
        const v: HealthInfo = await r.json();
        setHealth(v);
      }
    } catch {
      setHealth(null);
    } finally {
      setHealthChecking(false);
    }
  }

  useEffect(() => {
    refreshHealth();
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = `BriefReady — ${t(lang, "Turn a messy request into a clear brief")}`;
  }, [lang]);

  useEffect(() => {
    if (active && markRef.current) {
      markRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [active]);

  function initQuestionSelection(res: Analysis) {
    const sel: Record<string, boolean> = {};
    for (const q of res.client_questions) sel[q.id] = true;
    setSelectedQuestions(sel);
  }

  async function analyse(input = text, options: { plain_level?: string; language?: string } = {}) {
    setLoading(true);
    setError("");
    setActive("");
    setReconcileNotice("");
    try {
      const nextLevel = options.plain_level || level;
      const nextLang = options.language || lang;
      const r = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: input, plain_level: nextLevel, language: nextLang }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(apiFailure(lang, r.status));
      }
      const res: Analysis = await r.json();
      setSource(input);
      setData(res);
      setEdits({});
      setStatusOverrides({});
      setDone({});
      setAnswers({});
      initQuestionSelection(res);
      setMsg(res.client_message);
      setTab("brief");
      go("review");
    } catch (e) {
      const message = (e as Error).message || "";
      setError(message === "Failed to fetch" ? t(lang, "AI service is temporarily unavailable. Please try again.") : message || t(lang, "Could not reach the analysis service."));
    } finally {
      setLoading(false);
    }
  }

  function go(s: Step) {
    setStep(s);
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function clearAll() {
    setText("");
    setData(null);
    setSource("");
    setError("");
    setActive("");
    setEdits({});
    setStatusOverrides({});
    setDone({});
    setAnswers({});
    setSelectedQuestions({});
    setMsg("");
    setReconcileNotice("");
    setStep("paste");
    setAssistantQuestion("");
    setAssistantAnswer(null);
    setAssistantHistory([]);
    setAssistantError("");
  }

  function clearConversation() {
    setAssistantQuestion("");
    setAssistantAnswer(null);
    setAssistantHistory([]);
    setAssistantError("");
  }

  async function askAssistant(question = assistantQuestion) {
    const q = question.trim();
    if (!q) return;
    setAssistantQuestion(q);
    setAssistantLoading(true);
    setAssistantError("");
    try {
      const r = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, context: source, language: lang, history: assistantHistory }),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(apiFailure(lang, r.status));
      setAssistantAnswer({ ...body, question: q });
      setAssistantHistory(h =>
        [...h, { role: "user" as const, content: q }, { role: "assistant" as const, content: body.explanation }].slice(-8)
      );
    } catch (e) {
      const message = (e as Error).message || "";
      setAssistantError(message === "Failed to fetch" ? t(lang, "AI service is temporarily unavailable. Please try again.") : message || t(lang, "The explanation service is unavailable."));
    } finally {
      setAssistantLoading(false);
    }
  }

  async function refreshSuggestions(extraText = "") {
    if (!data) return;
    setSuggestLoading(true);
    try {
      const editedBody = SECTION_KEYS.flatMap(([k]) => (data.sections[k] ?? []).map(i => edits[i.id] ?? i.text)).join("\n");
      const combined = [source, editedBody, extraText].filter(Boolean).join("\n");
      const r = await fetch("/api/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: combined, language: lang }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(apiFailure(lang, r.status));
      }
      const body = await r.json();
      if (Array.isArray(body.suggestions)) {
        setData(prev => (prev ? { ...prev, build_suggestions: body.suggestions } : prev));
        showToast(t(lang, "Updated build suggestions"));
      }
    } catch (e) {
      const message = (e as Error).message || "";
      setError(message === "Failed to fetch" ? t(lang, "AI service is temporarily unavailable. Please try again.") : message || t(lang, "Could not refresh suggestions."));
    } finally {
      setSuggestLoading(false);
    }
  }

  async function reconcileAnswers() {
    if (!data) return;
    setReconcileLoading(true);
    setError("");
    setReconcileNotice("");
    try {
      const r = await fetch("/api/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: source,
          analysis: data,
          answers,
          edits,
          language: lang,
          plain_level: level,
        }),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(apiFailure(lang, r.status));
      const updated: Analysis = body.analysis;
      setData(updated);
      const addedText = Object.values(answers)
        .map(v => v.trim())
        .filter(Boolean)
        .join("\n");
      if (addedText) {
        setSource(prev => `${prev}\n\n[Client answers]\n${addedText}`);
      }
      setAnswers({});
      initQuestionSelection(updated);
      setMsg(updated.client_message);
      setReconcileNotice(t(lang, "Brief updated from answers"));
      showToast(t(lang, "Brief updated from answers"));
    } catch (e) {
      const message = (e as Error).message || "";
      setError(message === "Failed to fetch" ? t(lang, "AI service is temporarily unavailable. Please try again.") : message || t(lang, "Could not update brief from answers."));
    } finally {
      setReconcileLoading(false);
    }
  }

  async function redraftMessage() {
    if (!data) return;
    const chosen = data.client_questions.filter(q => selectedQuestions[q.id] !== false).map(q => q.question);
    if (!chosen.length) {
      setMsg("");
      return;
    }
    setDraftLoading(true);
    setError("");
    try {
      const r = await fetch("/api/draft-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questions: chosen, clientName, tone, language: lang }),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(apiFailure(lang, r.status));
      setMsg(body.message);
      showToast(t(lang, "Drafted client message"));
    } catch (e) {
      const message = (e as Error).message || "";
      setError(message === "Failed to fetch" ? t(lang, "AI service is temporarily unavailable. Please try again.") : message || t(lang, "Could not draft message."));
    } finally {
      setDraftLoading(false);
    }
  }

  function showToast(label: string) {
    setCopied(label);
    setTimeout(() => setCopied(prev => (prev === label ? "" : prev)), 2400);
  }

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`${t(lang, "Copied")} ${t(lang, key)}`);
    } catch {
      setError(t(lang, "Copy was blocked by the browser. Select the text and copy it manually."));
    }
  }

  function addCustomItem(sectionKey: string) {
    const valText = newItemText.trim();
    if (!valText || !data) return;
    const customItem: Item = {
      id: `custom-${sectionKey}-${Date.now()}`,
      text: valText,
      quote: "",
      status: "confirmed",
      source: "stated",
    };
    setData({
      ...data,
      sections: {
        ...data.sections,
        [sectionKey]: [...(data.sections[sectionKey] ?? []), customItem],
      },
    });
    setNewItemText("");
    setAddingSection(null);
  }

  function addCustomDeliverable() {
    const item = newDeliverable.trim();
    if (!item || !data) return;
    if (data.deliverables.some(d => d.item.toLowerCase() === item.toLowerCase())) {
      setNewDeliverable("");
      return;
    }
    setData({
      ...data,
      deliverables: [...data.deliverables, { item, source: "stated" }],
    });
    setNewDeliverable("");
  }

  const val = (i: Item) => edits[i.id] ?? i.text;
  const statusOf = (i: Item): Status => statusOverrides[i.id] ?? i.status;

  const sectionText = (k: string, label: string, markdown = false) => {
    const items = (data?.sections[k] ?? []).filter(i => {
      const s = statusOf(i);
      return s === "confirmed" || (includeUnclearInExport && s === "unclear");
    });
    const lines = items.map(i => {
      const tag = statusOf(i) === "unclear" ? ` *(${t(lang, "Unclear")})*` : "";
      return `- ${val(i)}${markdown ? tag : statusOf(i) === "unclear" ? ` (${t(lang, "Unclear")})` : ""}`;
    });
    const heading = markdown ? `## ${label}` : label;
    return `${heading}\n${lines.length ? lines.join("\n") : `- ${t(lang, "To be confirmed")}`}`;
  };

  const fullBrief = (markdown = false) => {
    if (!data) return "";
    const title = t(lang, "Project Brief");
    const header = markdown ? `# ${title}\n\n> ${t(lang, "Drafted with BriefReady. Review before sharing.")}\n\n` : `${title} (${t(lang, "Drafted with BriefReady — review before sharing")})\n\n`;
    return header + SECTION_KEYS.map(([k, l]) => sectionText(k, sectionTitle(lang, k, l), markdown)).join("\n\n");
  };

  function downloadBrief() {
    const content = fullBrief(true);
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "project-brief.md";
    a.click();
    URL.revokeObjectURL(url);
    showToast(t(lang, "Downloaded project-brief.md"));
  }

  const counts = useMemo(() => {
    const all = data ? Object.values(data.sections).flat() : [];
    return {
      confirmed: all.filter(i => (statusOverrides[i.id] ?? i.status) === "confirmed").length,
      unclear: data?.unclear.length ?? 0,
      missing: data?.missing_decisions.length ?? 0,
      conflicts: data?.conflicts.length ?? 0,
    };
  }, [data, statusOverrides]);

  const original = useMemo(() => {
    const at = active ? source.toLowerCase().indexOf(active.toLowerCase()) : -1;
    if (at < 0) return source;
    return (
      <>
        {source.slice(0, at)}
        <mark ref={markRef}>{source.slice(at, at + active.length)}</mark>
        {source.slice(at + active.length)}
      </>
    );
  }, [active, source]);

  const quickQuestions = useMemo(() => {
    if (!data) return [];
    const terms = data.glossary.slice(0, 4).map(g => t(lang, "What does {term} mean here?").replace("{term}", g.term));
    const unclear = data.unclear.slice(0, 2).map(u => t(lang, "How should we clarify {phrase}?").replace("{phrase}", `“${u.phrase}”`));
    return [...new Set([...terms, ...unclear])].slice(0, 5);
  }, [data]);

  const answeredCount = useMemo(
    () => Object.values(answers).filter(v => v.trim().length > 0).length,
    [answers]
  );

  const reached = (s: Step) => s === "paste" || !!data;
  const progress = Object.values(done).filter(Boolean).length;
  const visibleSections = SECTION_KEYS.filter(([k]) => showEmptySections || (data?.sections[k]?.length ?? 0) > 0);
  const hiddenEmptySections = SECTION_KEYS.filter(([k]) => (data?.sections[k]?.length ?? 0) === 0);

  return (
    <>
      <a className="skip" href="#main">
        {t(lang, "Skip to content")}
      </a>

      <header className="topbar">
        <div className="bar-in">
          <a
            className="brand"
            href="#"
            onClick={e => {
              e.preventDefault();
              go("paste");
            }}
            aria-label={t(lang, "BriefReady home")}
          >
            <span className="logo" aria-hidden="true">
              B
            </span>
            <span className="brand-text">
              <strong>BriefReady</strong>
            <small>{t(lang, "Quote-Locked Briefs")}</small>
            </span>
          </a>

          <nav className="steps" aria-label={t(lang, "Progress")}>
            {STEPS.map(([s, l], n) => {
              const isDone = !!data && ((s === "paste") || (s === "review" && step === "send"));
              return (
                <button
                  key={s}
                  className={`step ${step === s ? "on" : ""} ${isDone ? "done" : ""}`}
                  disabled={!reached(s)}
                  aria-current={step === s ? "step" : undefined}
                  onClick={() => go(s)}
                >
                  <span className="num">{isDone ? "✓" : n + 1}</span>
                  <span className="sl">{t(lang, l)}</span>
                </button>
              );
            })}
          </nav>

          <div className="tools">
            <div className="api-status-wrap">
              <button
                type="button"
                className={`api-pill ${health?.aiEnabled ? "live" : "local"}`}
                onClick={() => setHealthOpen(o => !o)}
                aria-expanded={healthOpen}
                title={t(lang, "Inspect AI connection status")}
              >
                <span className="dot" aria-hidden="true" />
                <span>{health ? (health.aiEnabled ? t(lang, "AI connected") : t(lang, "AI unavailable")) : t(lang, "Checking API…")}</span>
              </button>

              {healthOpen && (
                <div className="api-popover card" role="dialog" aria-label={t(lang, "API connection details")}>
                  <div className="ch">
                    <strong>{t(lang, "AI connection")}</strong>
                    <button type="button" className="link" onClick={() => setHealthOpen(false)}>
                      {t(lang, "Close")}
                    </button>
                  </div>
                  <dl className="api-dl">
                    <dt>{t(lang, "Status")}</dt>
                    <dd>{health?.ok ? t(lang, "Connected (/api/health)") : t(lang, "Offline or unreachable")}</dd>
                  </dl>

                  <div className="api-config-form">
                    <p className="muted api-help">
                      {t(lang, "The AI API key stays in the server .env file and is never sent to the browser.")}
                    </p>
                    <button type="button" className="ghost sm-btn" onClick={refreshHealth} disabled={healthChecking}>
                      {healthChecking ? t(lang, "Checking…") : t(lang, "Re-check connection")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <label className="sr" htmlFor="lv">
              {t(lang, "Explanation level")}
            </label>
            <select
              id="lv"
              value={level}
              onChange={e => {
                const next = e.target.value;
                setLevel(next);
                if (data) analyse(source, { plain_level: next });
              }}
              title={t(lang, "Explanation level")}
            >
              <option value="simple">{t(lang, "Simple")}</option>
              <option value="standard">{t(lang, "Standard")}</option>
              <option value="technical">{t(lang, "Technical")}</option>
            </select>

            <label className="sr" htmlFor="lg">
              {t(lang, "Output language for generated brief, questions, and explanations")}
            </label>
            <select
              id="lg"
              value={lang}
              onChange={e => {
                const next = e.target.value;
                setLang(next);
                if (data) analyse(source, { language: next });
              }}
              title={t(lang, "Generated brief and assistant text use this language; source quotes remain unchanged")}
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="ta">தமிழ்</option>
              <option value="te">తెలుగు</option>
              <option value="ml">മലയാളം</option>
              <option value="kn">ಕನ್ನಡ</option>
              <option value="bn">বাংলা</option>
            </select>

            {data && (
              <button className="ghost" onClick={clearAll}>
                {t(lang, "Clear")}
              </button>
            )}
          </div>
        </div>
      </header>

      <p className="privacy" role="note">
        {health?.aiEnabled ? t(lang, "Your requests are not saved.") : t(lang, "AI service unavailable.")}
      </p>

      <aside className="agent-sidebar" aria-labelledby="assistant-title">
        <section className="card pad assistant">
          <div className="ch">
            <div>
              <h2 id="assistant-title">{t(lang, "Ask me")}</h2>
            </div>
            <button type="button" className="link" onClick={clearConversation} disabled={!assistantHistory.length && !assistantQuestion} aria-label={t(lang, "Clear conversation")}>
              {assistantHistory.length ? "Clear" : ""}
            </button>
          </div>

          {quickQuestions.length > 0 && (
            <div className="quick-chips" aria-label={t(lang, "Suggested questions")}>
              {quickQuestions.map(q => (
                <button key={q} type="button" className="chip-btn sm" disabled={assistantLoading} onClick={() => askAssistant(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}

          <form className="assistant-form" onSubmit={e => { e.preventDefault(); askAssistant(); }}>
            <label className="sr" htmlFor="assistant-question">{t(lang, "Word or question to explain")}</label>
            <input
              id="assistant-question"
              value={assistantQuestion}
              onChange={e => setAssistantQuestion(e.target.value)}
              placeholder={t(lang, "Ask a question…")}
              maxLength={500}
            />
            <button className="primary" disabled={assistantLoading || !assistantQuestion.trim()}>
              {assistantLoading ? t(lang, "Explaining…") : t(lang, "Ask")}
            </button>
          </form>

          {assistantError && <p className="err-inline" role="alert">{assistantError}</p>}
          {assistantAnswer?.warning && <p className="mode-note" role="status">{assistantAnswer.warning}</p>}

          {assistantHistory.length > 0 && (
            <div className="assistant-thread" aria-live="polite">
              {assistantHistory.map((m, n) => (
                <div className={`assistant-message ${m.role}`} key={`${n}-${m.role}`}>
                  <span>{m.role === "user" ? t(lang, "You") : "BriefReady"}</span>
                  <p>{m.content}</p>
                </div>
              ))}
            </div>
          )}

          {assistantAnswer && (
            <div className="assistant-answer" aria-live="polite">
              <div className="visual-flow" role="img" aria-label={assistantAnswer.visual.alt}>
                {assistantAnswer.visual.labels.map((label, n) => (
                  <div className="visual-step" key={`${label}-${n}`}>
                    {n > 0 && <span className="visual-arrow" aria-hidden="true">→</span>}
                    <span>{label}</span>
                  </div>
                ))}
              </div>
              <p className="visual-caption">{t(lang, "AI concept flow")}</p>
            </div>
          )}
        </section>
      </aside>

      <main id="main" ref={top}>
        <div className="live" aria-live="polite">
          {loading && (
            <p className="state">
              <span className="spin" aria-hidden="true" /> {t(lang, "Reading the request, checking every quote, and mapping open decisions…")}
            </p>
          )}
          {copied && <p className="toast">✓ {copied}</p>}
        </div>

        {error && (
          <div className="err" role="alert">
            <span>
              <strong>{t(lang, "Something went wrong.")}</strong> {error}
            </span>
            <button className="ghost" onClick={() => analyse()}>
              {t(lang, "Retry")}
            </button>
          </div>
        )}

        {step === "paste" && (
          <section className="hero" aria-labelledby="h-in">
            <span className="eyebrow">{t(lang, "Client Request → Structured Scope")}</span>
            <h1 id="h-in">
              {t(lang, "Turn a messy request into a clear brief")}
            </h1>
            <p className="sub">
              {t(lang, "Paste what your client sent. BriefReady separates confirmed facts from vague wording, locks every claim to an exact source quote, and prepares polite client questions.")}
            </p>

            <div className="card pad composer">
              <div className="composer-head">
                <label htmlFor="req" className="lab">
                  {t(lang, "Project request")}
                </label>
              </div>

              <textarea
                id="req"
                rows={7}
                maxLength={MAX_CHARS}
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder={t(lang, "Paste a client email, WhatsApp thread, or meeting note here (at least 10 characters)…")}
              />

              <div className="actions">
                <span className="count">
                  {text.length.toLocaleString(lang)} / {MAX_CHARS.toLocaleString(lang)} {t(lang, "characters")}
                </span>
                <div className="spacer" />
                {text && (
                  <button type="button" className="ghost" onClick={() => setText("")} disabled={loading}>
                    {t(lang, "Clear text")}
                  </button>
                )}
                <button className="primary" disabled={!health?.aiEnabled || loading || text.trim().length < 10} onClick={() => analyse()}>
                  {loading ? t(lang, "Analysing…") : t(lang, "Analyse request →")}
                </button>
              </div>
            </div>

            <ul className="how">
              <li>
                <span className="how-num">01</span>
                  <b>{t(lang, "Paste raw context")}</b>
                  <span>{t(lang, "Drop in any chat message, email, or rough voice transcript.")}</span>
              </li>
              <li>
                <span className="how-num">02</span>
                  <b>{t(lang, "Verify with Quote-Lock")}</b>
                  <span>{t(lang, "Click any requirement to highlight the exact client quote side-by-side.")}</span>
              </li>
              <li>
                <span className="how-num">03</span>
                  <b>{t(lang, "Resolve & export")}</b>
                  <span>{t(lang, "Send client questions, reconcile their answers back into the brief, and export.")}</span>
              </li>
            </ul>
          </section>
        )}

        {step === "review" && data && (
          <>
            <div className="stats" aria-label={t(lang, "Summary")}>
              <div className="stat confirmed">
                <b>{counts.confirmed}</b>
                <span>✓ {t(lang, "Confirmed")}</span>
              </div>
              <div className="stat unclear">
                <b>{counts.unclear}</b>
                <span>? {t(lang, "Unclear")}</span>
              </div>
              <div className="stat missing">
                <b>{counts.missing}</b>
                <span>✕ {t(lang, "Missing")}</span>
              </div>
              {counts.conflicts > 0 && (
                <div className="stat conflict">
                  <b>{counts.conflicts}</b>
                  <span>⚡ {t(lang, "Conflicts")}</span>
                </div>
              )}
              <div className="stat-action">
                <p className="draft">{t(lang, "Quote-Lock verified")} · {data.meta.quote_lock_rejected} {t(lang, "unsupported claims downgraded")}</p>
                <button className="primary" onClick={() => go("send")}>
                  {t(lang, "Client Q&A & Export →")}
                </button>
              </div>
            </div>

            {data.meta.warning && (
              <p className="mode-note" role="status">
                {data.meta.warning}
              </p>
            )}

            <div className="split">
              <aside className="card pad orig" aria-labelledby="oh">
                <div className="ch">
                  <h2 id="oh">{t(lang, "Original request")}</h2>
                  {active && (
                    <button className="link" onClick={() => setActive("")}>
                      {t(lang, "Clear highlight")}
                    </button>
                  )}
                </div>
                <p className="doc">{original}</p>
                <p className="hint">
                  {active
                    ? `${t(lang, "Highlighting")}: “${active.slice(0, 64)}${active.length > 64 ? "…" : ""}”`
                    : t(lang, "Click any quoted phrase on the right to jump to it here.")}
                </p>
              </aside>

              <div className="work">
                <div className="tabs-row">
                  <div className="tabs" role="tablist" aria-label={t(lang, "Review sections")}>
                    {(
                      [
                        ["brief", t(lang, "Brief")],
                        ["gaps", `${t(lang, "Gaps & conflicts")} (${counts.unclear + counts.missing + counts.conflicts})`],
                        ["checklist", `${t(lang, "Checklist")} (${progress}/${data.deliverables.length})`],
                      ] as [Tab, string][]
                    ).map(([t, l]) => (
                      <button
                        key={t}
                        role="tab"
                        aria-selected={tab === t}
                        className={tab === t ? "on" : ""}
                        onClick={() => setTab(t)}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                </div>

                {tab === "brief" && (
                  <>
                    <div className="section-toolbar">
                      <span className="muted">
                        {t(lang, "Showing")} {visibleSections.length} {t(lang, "of")} {SECTION_KEYS.length} {t(lang, "brief sections")}
                      </span>
                      {hiddenEmptySections.length > 0 && (
                        <button
                          type="button"
                          className="link"
                          onClick={() => setShowEmptySections(v => !v)}
                        >
                          {showEmptySections
                            ? t(lang, "Hide empty sections")
                            : `${t(lang, "Show empty sections")} (${hiddenEmptySections.length})`}
                        </button>
                      )}
                    </div>

                    {visibleSections.map(([k, rawLabel]) => {
                      const label = sectionTitle(lang, k, rawLabel);
                      const items = data.sections[k] ?? [];
                      return (
                        <section key={k} className="card sec" aria-labelledby={`h-${k}`}>
                          <div className="ch">
                            <div className="sec-title">
                              <h2 id={`h-${k}`}>{label}</h2>
                              <span className="count-pill">{items.length}</span>
                            </div>
                            <div className="sec-actions">
                              <button
                                type="button"
                                className="link"
                                onClick={() => {
                                  setAddingSection(addingSection === k ? null : k);
                                  setNewItemText("");
                                }}
                              >
                                + {t(lang, "Add")}
                              </button>
                              <button type="button" className="link" onClick={() => copy(label, sectionText(k, label))}>
                                {t(lang, "Copy")}
                              </button>
                            </div>
                          </div>

                          {items.length === 0 && addingSection !== k && (
                            <p className="muted">{t(lang, "Not stated yet. Click + Add to define it manually.")}</p>
                          )}

                          {items.map(i => {
                            const currentStatus = statusOf(i);
                            return (
                              <div className="item" key={i.id}>
                                <Badge
                                  s={currentStatus}
                                  lang={lang}
                                  onClick={() =>
                                    setStatusOverrides(prev => ({
                                      ...prev,
                                      [i.id]: NEXT_STATUS[currentStatus],
                                    }))
                                  }
                                />
                                <div className="body">
                                  <label className="sr" htmlFor={`e-${i.id}`}>
                                    {t(lang, "Edit")} {label}
                                  </label>
                                  <input
                                    id={`e-${i.id}`}
                                    value={val(i)}
                                    onChange={e => setEdits({ ...edits, [i.id]: e.target.value })}
                                  />
                                  <div className="item-meta">
                                    {i.quote && (
                                      <button
                                        type="button"
                                        className={`quote ${active === i.quote ? "active" : ""}`}
                                        onClick={() => setActive(active === i.quote ? "" : i.quote)}
                                      >
                                        “{i.quote}”<span className="sr"> {t(lang, "show in original")}</span>
                                      </button>
                                    )}
                                    <span className="source-tag">
                                    {t(lang, i.source === "inferred" ? "Inferred" : "Stated")}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}

                          {addingSection === k && (
                            <form
                              className="inline-add"
                              onSubmit={e => {
                                e.preventDefault();
                                addCustomItem(k);
                              }}
                            >
                              <input
                                autoFocus
                                value={newItemText}
                                onChange={e => setNewItemText(e.target.value)}
                                    placeholder={`${t(lang, "Add a confirmed item")} · ${label}…`}
                              />
                              <button type="submit" className="primary" disabled={!newItemText.trim()}>
                                {t(lang, "Save")}
                              </button>
                              <button type="button" className="ghost" onClick={() => setAddingSection(null)}>
                                {t(lang, "Cancel")}
                              </button>
                            </form>
                          )}
                        </section>
                      );
                    })}

                    <section className="card sec" aria-labelledby="glossary-title">
                      <div className="ch">
                      <h2 id="glossary-title">{t(lang, "Abbreviations & technical terms")}</h2>
                      <span className="sug">{t(lang, "Ask BriefReady")}</span>
                      </div>
                      {data.glossary.length === 0 && (
                        <p className="muted">{t(lang, "No common technical terms detected. You can ask about any word below.")}</p>
                      )}
                      {data.glossary.map(g => (
                        <div className="term-row" key={`${g.term}-${g.expansion}`}>
                          <div>
                            <strong>{g.term}</strong>
                            <span className="term-exp">{g.expansion}</span>
                            <p className="muted">{g.explanation}</p>
                          </div>
                          <button type="button" className="ghost" onClick={() => askAssistant(g.term)}>
                            {t(lang, "Explain")}
                          </button>
                        </div>
                      ))}
                    </section>

                    <section className="card sec" aria-labelledby="build-title">
                      <div className="ch">
                        <div>
                          <h2 id="build-title">{t(lang, "Build suggestions")}</h2>
                          <span className="muted">{t(lang, "Official docs matched to your brief")}</span>
                        </div>
                        <button
                          type="button"
                          className="ghost sm-btn"
                          onClick={() => refreshSuggestions()}
                          disabled={suggestLoading}
                        >
                          {suggestLoading ? t(lang, "Refreshing…") : t(lang, "Refresh suggestions")}
                        </button>
                      </div>
                      {data.build_suggestions.length === 0 && (
                        <p className="muted">
                          {t(lang, "No specific tool suggestion yet. Edit the brief or ask the assistant about your planned approach, then refresh.")}
                        </p>
                      )}
                      {data.build_suggestions.map((s, n) => (
                        <article className="suggestion" key={`${s.name}-${n}`}>
                          <div className="ch">
                            <h3>{s.name}</h3>
                            <a href={s.url} target="_blank" rel="noreferrer">
                              {t(lang, "Official docs ↗")}
                            </a>
                          </div>
                          <p>{s.reason}</p>
                          <details>
                            <summary>{t(lang, "Why and what to check")}</summary>
                            <p>{s.detail}</p>
                          </details>
                        </article>
                      ))}
                    </section>
                  </>
                )}

                {tab === "gaps" && (
                  <>
                    {data.conflicts.length > 0 && (
                      <section className="card sec">
                        <div className="ch">
                          <h2>{t(lang, "Conflicting instructions")}</h2>
                          <span className="pri High">{t(lang, "Needs decision")}</span>
                        </div>
                        {data.conflicts.map((c, n) => (
                          <div className="conflict-card" key={n}>
                            <div className="conflict-quotes">
                              {c.a_quote && (
                                <button type="button" className="quote" onClick={() => setActive(c.a_quote)}>
                                  “{c.a_quote}”
                                </button>
                              )}
                              <span className="vs">vs</span>
                              {c.b_quote && (
                                <button type="button" className="quote" onClick={() => setActive(c.b_quote)}>
                                  “{c.b_quote}”
                                </button>
                              )}
                            </div>
                            <p className="muted">{c.explanation}</p>
                          </div>
                        ))}
                      </section>
                    )}

                    <section className="card sec">
                      <h2>{t(lang, "Unclear wording")}</h2>
                      {data.unclear.length === 0 && <p className="muted">{t(lang, "No ambiguous terms flagged.")}</p>}
                      {data.unclear.map(u => (
                        <div className="item" key={u.phrase}>
                          <Badge s="unclear" lang={lang} />
                          <div className="body">
                            <div className="item-meta">
                              <button type="button" className="quote" onClick={() => setActive(u.quote)}>
                                “{u.phrase}”
                              </button>
                              <button
                                type="button"
                                className="link"
                                onClick={() => askAssistant(`What should we clarify about "${u.phrase}"?`)}
                              >
                                {t(lang, "Ask assistant")}
                              </button>
                            </div>
                            <p className="muted">{u.why_unclear}</p>
                            {u.possible_meanings.length > 0 && (
                              <div className="meaning-chips">
                                {u.possible_meanings.map(m => (
                                  <span className="sug" key={m}>
                                    {m}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </section>

                    <section className="card sec">
                      <h2>{t(lang, "Missing decisions")}</h2>
                      {data.missing_decisions.length === 0 && (
                        <p className="muted">{t(lang, "All key decision areas have been addressed.")}</p>
                      )}
                      {data.missing_decisions.map(m => (
                        <div className="item" key={m.topic}>
                          <Badge s="missing" lang={lang} />
                          <div className="body">
                            <p className="row2">
                              <strong>{m.topic}</strong>
                              <span className={`pri ${m.priority}`}>{t(lang, m.priority)}</span>
                            </p>
                            <p className="muted">{m.why_it_matters}</p>
                          </div>
                        </div>
                      ))}
                    </section>
                  </>
                )}

                {tab === "checklist" && (
                  <section className="card sec">
                    <div className="ch">
                      <h2>{t(lang, "Deliverables checklist")}</h2>
                      <span className="muted">
                        {progress}/{data.deliverables.length} {t(lang, "done")}
                      </span>
                    </div>
                    <div className="meter" aria-hidden="true">
                      <i
                        style={{
                          width: `${data.deliverables.length ? (progress / data.deliverables.length) * 100 : 0}%`,
                        }}
                      />
                    </div>
                    {data.deliverables.map(d => (
                      <label className="check" key={d.item}>
                        <input
                          type="checkbox"
                          checked={!!done[d.item]}
                          onChange={e => setDone({ ...done, [d.item]: e.target.checked })}
                        />
                        <span className={done[d.item] ? "checked-label" : ""}>{d.item}</span>
                        {d.source === "inferred" && <span className="sug">{t(lang, "Suggested")}</span>}
                      </label>
                    ))}
                    <form
                      className="inline-add"
                      onSubmit={e => {
                        e.preventDefault();
                        addCustomDeliverable();
                      }}
                    >
                      <input
                        value={newDeliverable}
                        onChange={e => setNewDeliverable(e.target.value)}
                        placeholder={t(lang, "Add another deliverable…")}
                      />
                      <button type="submit" className="ghost" disabled={!newDeliverable.trim()}>
                        {t(lang, "Add")}
                      </button>
                    </form>
                  </section>
                )}

              </div>
            </div>

            <div className="nav">
              <button className="ghost" onClick={() => go("paste")}>
                {t(lang, "← Edit request")}
              </button>
              <button className="primary" onClick={() => go("send")}>
                {t(lang, "Next: Client Q&A & Send →")}
              </button>
            </div>
          </>
        )}

        {step === "send" && data && (
          <>
            <div className="send-head">
              <div>
                <h1 className="h1s">{t(lang, "Ready to send & reconcile")}</h1>
                <p className="muted">
                  {t(lang, "Send open questions to your client, paste their replies when they arrive, and update the brief automatically.")}
                </p>
              </div>
              <button className="ghost" onClick={() => go("review")}>
                {t(lang, "← Back to review")}
              </button>
            </div>

            {reconcileNotice && (
              <p className="success-note" role="status">
                ✓ {reconcileNotice}
              </p>
            )}

            <div className="grid2">
              <section className="card pad" aria-labelledby="qh">
                <div className="ch">
                  <h2 id="qh">
                    {t(lang, "Questions for the client")} <span className="sug">{data.client_questions.length} {t(lang, "open")}</span>
                  </h2>
                </div>

                {data.client_questions.length === 0 ? (
                  <p className="muted">
                    {t(lang, "All open client questions have been resolved! Review your updated brief on the right.")}
                  </p>
                ) : (
                  <>
                    {data.client_questions.map(q => (
                      <div className="q" key={q.id}>
                        <div className="q-top">
                          <label className="q-check">
                            <input
                              type="checkbox"
                              checked={selectedQuestions[q.id] !== false}
                              onChange={e =>
                                setSelectedQuestions(prev => ({ ...prev, [q.id]: e.target.checked }))
                              }
                            />
                            <span>
                              <span className={`pri ${q.priority}`}>{t(lang, q.priority)}</span>{" "}
                              <strong>{q.resolves}:</strong> {q.question}
                            </span>
                          </label>
                        </div>
                        <label className="sr" htmlFor={`a-${q.id}`}>
                          {t(lang, "Client answer for")} {q.resolves}
                        </label>
                        <input
                          id={`a-${q.id}`}
                          placeholder={t(lang, "Paste the client’s answer when it arrives…")}
                          value={answers[q.id] ?? ""}
                          onChange={e => setAnswers({ ...answers, [q.id]: e.target.value })}
                        />
                      </div>
                    ))}

                    <div className="reconcile-bar">
                      <span className="muted">
                        {answeredCount > 0
                          ? `${answeredCount} ${t(lang, answeredCount === 1 ? "answer ready to add to your brief" : "answers ready to add to your brief")}`
                          : t(lang, "Type client answers above to turn them into Confirmed brief items")}
                      </span>
                      <button
                        type="button"
                        className="primary"
                        disabled={answeredCount === 0 || reconcileLoading}
                        onClick={reconcileAnswers}
                      >
                        {reconcileLoading ? t(lang, "Updating brief…") : t(lang, "Incorporate answers into brief")}
                      </button>
                    </div>
                  </>
                )}
              </section>

              <div className="stack">
                <section className="card pad">
                  <div className="ch">
                    <h2>{t(lang, "Message to client")}</h2>
                    <button
                      type="button"
                      className="ghost sm-btn"
                      onClick={redraftMessage}
                      disabled={draftLoading}
                    >
                      {draftLoading ? t(lang, "Drafting…") : t(lang, "Draft message")}
                    </button>
                  </div>
                  <div className="draft-controls">
                    <input
                      aria-label={t(lang, "Client name (optional)")}
                      placeholder={t(lang, "Client name (optional)")}
                      value={clientName}
                      onChange={e => setClientName(e.target.value)}
                    />
                    <select
                      aria-label={t(lang, "Message tone")}
                      value={tone}
                      onChange={e => setTone(e.target.value as Tone)}
                    >
                      <option value="friendly">{t(lang, "Friendly tone")}</option>
                      <option value="formal">{t(lang, "Formal tone")}</option>
                      <option value="concise">{t(lang, "Concise tone")}</option>
                    </select>
                  </div>
                  <label className="sr" htmlFor="msg">
                    {t(lang, "Message")}
                  </label>
                  <textarea id="msg" rows={7} value={msg} onChange={e => setMsg(e.target.value)} />
                  <button className="primary full" onClick={() => copy("message", msg)}>
                    {t(lang, "Copy message")}
                  </button>
                </section>

                <section className="card pad">
                  <div className="ch">
                    <h2>{t(lang, "Your compiled brief")}</h2>
                    <label className="toggle-inline">
                      <input
                        type="checkbox"
                        checked={includeUnclearInExport}
                        onChange={e => setIncludeUnclearInExport(e.target.checked)}
                      />
                      <span>{t(lang, "Include unclear")}</span>
                    </label>
                  </div>
                  <pre className="brief-preview">{fullBrief(false)}</pre>
                  <div className="export-actions">
                    <button className="primary" onClick={() => copy("plain brief", fullBrief(false))}>
                      {t(lang, "Copy text")}
                    </button>
                    <button className="ghost" onClick={() => copy("Markdown brief", fullBrief(true))}>
                      {t(lang, "Copy Markdown")}
                    </button>
                    <button className="ghost" onClick={downloadBrief}>
                      {t(lang, "Download .md")}
                    </button>
                  </div>
                </section>
              </div>
            </div>

            <div className="nav">
              <button className="ghost" onClick={() => go("review")}>
                {t(lang, "← Back to review")}
              </button>
              <button className="ghost" onClick={clearAll}>
                {t(lang, "Start a new request")}
              </button>
            </div>
          </>
        )}
      </main>

      <footer className="foot">
        {data
          ? `${t(lang, "Analysis complete")} · Quote-Lock: ${data.meta.quote_lock_rejected} ${t(lang, "unsupported confirmations downgraded")}`
          : t(lang, "Quote-Lock checks that every Confirmed item maps to an exact source quote")}{" "}
        · BriefReady
      </footer>
    </>
  );
}
