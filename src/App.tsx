import { useEffect, useMemo, useRef, useState } from "react";
import { SECTION_KEYS, type Analysis, type HealthInfo, type Item, type Status } from "./types";
import { sectionTitle, t } from "./i18n";
import { ClientReviewPage } from "./ClientReviewPage";
import { decodeShare, encodeShare, isReviewResponse, isReviewShare, shareUrl, type ReviewResponse, type ReviewShare, type ShareRoute } from "./clientReview";

const ICON: Record<Status, string> = { confirmed: "✓", unclear: "?", missing: "✕" };
const LABEL: Record<Status, string> = { confirmed: "Confirmed", unclear: "Unclear", missing: "Missing" };
const NEXT_STATUS: Record<Status, Status> = { confirmed: "unclear", unclear: "missing", missing: "confirmed" };
const MAX_CHARS = 6000;
const DRAFT_KEY = "briefready.draft.v1";
const SPEECH_LOCALES: Record<string, string> = { en: "en-IN", hi: "hi-IN", ta: "ta-IN", te: "te-IN", ml: "ml-IN", kn: "kn-IN", bn: "bn-IN" };

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};
type BrowserWindow = Window & { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };

type SavedDraft = {
  step?: Step; tab?: Tab; text?: string; level?: string; lang?: string; data?: Analysis | null; source?: string;
  edits?: Record<string, string>; statusOverrides?: Record<string, Status>; done?: Record<string, boolean>;
  answers?: Record<string, string>; selectedQuestions?: Record<string, boolean>; clientName?: string; tone?: Tone;
  msg?: string; includeUnclearInExport?: boolean;
};

function restoreDraft(): SavedDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as SavedDraft;
    if (typeof saved.text !== "string" || saved.text.length > MAX_CHARS) return null;
    return saved;
  } catch { return null; }
}

function readShareHash(): { kind: "review" | "response"; token: string } | null {
  const match = /^#client-(review|response)=([A-Za-z0-9_-]+)$/.exec(window.location.hash);
  return match ? { kind: match[1] as "review" | "response", token: match[2] } : null;
}

type Step = "paste" | "review" | "send" | "compiled";
type Tab = "brief" | "gaps" | "checklist";
type Tone = "friendly" | "formal" | "concise";

function apiFailure(lang: string, status: number, detail = ""): string {
  const reason = detail.toLowerCase();
  if (reason.includes("high demand") || reason.includes("overload")) {
    return t(lang, "The AI provider is busy. BriefReady retried automatically; please try again in a minute.");
  }
  if (reason.includes("api key") || reason.includes("permission") || reason.includes("unauthorized")) {
    return t(lang, "The AI connection needs attention. Check the server API key and retry.");
  }
  if (status === 429) return t(lang, "AI service quota or rate limit reached. Check service limits and retry.");
  if (status >= 500) return t(lang, "AI could not complete this request after automatic retries. Please try again shortly.");
  if (detail) return t(lang, detail);
  return t(lang, "Request could not be completed. Check your input and retry.");
}

function connectionFailure(lang: string): string {
  return t(lang, "Could not connect to BriefReady. Check that the app is running, then retry.");
}

const STEPS: [Step, string][] = [
  ["paste", "Paste"],
  ["review", "Review"],
  ["send", "Send"],
  ["compiled", "Compiled brief"],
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
  const [savedDraft] = useState(restoreDraft);
  const [step, setStep] = useState<Step>(savedDraft?.data && (savedDraft.step === "review" || savedDraft.step === "send" || savedDraft.step === "compiled") ? savedDraft.step : "paste");
  const [tab, setTab] = useState<Tab>(savedDraft?.tab || "brief");
  const [text, setText] = useState(savedDraft?.text || "");
  const [level, setLevel] = useState(savedDraft?.level || "standard");
  const [lang, setLang] = useState(savedDraft?.lang || "en");
  const [data, setData] = useState<Analysis | null>(savedDraft?.data || null);
  const [source, setSource] = useState(savedDraft?.source || "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>(savedDraft?.edits || {});
  const [statusOverrides, setStatusOverrides] = useState<Record<string, Status>>(savedDraft?.statusOverrides || {});
  const [done, setDone] = useState<Record<string, boolean>>(savedDraft?.done || {});
  const [answers, setAnswers] = useState<Record<string, string>>(savedDraft?.answers || {});
  const [selectedQuestions, setSelectedQuestions] = useState<Record<string, boolean>>(savedDraft?.selectedQuestions || {});
  const [clientName, setClientName] = useState(savedDraft?.clientName || "");
  const [tone, setTone] = useState<Tone>(savedDraft?.tone || "friendly");
  const [msg, setMsg] = useState(savedDraft?.msg || "");
  const [draftLoading, setDraftLoading] = useState(false);
  const [reconcileLoading, setReconcileLoading] = useState(false);
  const [reconcileNotice, setReconcileNotice] = useState("");
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [copied, setCopied] = useState("");
  const [showEmptySections, setShowEmptySections] = useState(false);
  const [addingSection, setAddingSection] = useState<string | null>(null);
  const [newItemText, setNewItemText] = useState("");
  const [newDeliverable, setNewDeliverable] = useState("");
  const [includeUnclearInExport, setIncludeUnclearInExport] = useState(savedDraft?.includeUnclearInExport || false);

  const [voiceLanguage, setVoiceLanguage] = useState("en");
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speechError, setSpeechError] = useState("");
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const retryAction = useRef<() => void>(() => {});
  const [shareRoute, setShareRoute] = useState<ShareRoute | null>(null);
  const [shareLoading, setShareLoading] = useState(!!readShareHash());
  const [shareError, setShareError] = useState("");
  const [shareWorking, setShareWorking] = useState(false);
  const [reviewLink, setReviewLink] = useState("");
  const [clientApproval, setClientApproval] = useState<boolean | null>(null);
  const [clientComment, setClientComment] = useState("");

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
  const assistantInputRef = useRef<HTMLInputElement>(null);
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
    let active = true;
    async function loadSharedRoute() {
      const match = readShareHash();
      if (!match) {
        setShareRoute(null);
        setShareLoading(false);
        setShareError("");
        return;
      }
      setShareLoading(true);
      setShareError("");
      try {
        const value = await decodeShare(match.token);
        if (!active) return;
        if (match.kind === "review" && isReviewShare(value)) setShareRoute({ kind: "review", payload: value });
        else if (match.kind === "response" && isReviewResponse(value)) setShareRoute({ kind: "response", payload: value });
        else throw new Error("This review link is incomplete or invalid.");
      } catch (e) {
        if (active) setShareError((e as Error).message || "This review link is incomplete or invalid.");
      } finally {
        if (active) setShareLoading(false);
      }
    }
    loadSharedRoute();
    window.addEventListener("hashchange", loadSharedRoute);
    return () => { active = false; window.removeEventListener("hashchange", loadSharedRoute); };
  }, []);

  useEffect(() => {
    try {
      if (!data && !text && !source) {
        sessionStorage.removeItem(DRAFT_KEY);
        return;
      }
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
        step, tab, text, level, lang, data, source, edits, statusOverrides, done, answers,
        selectedQuestions, clientName, tone, msg, includeUnclearInExport,
      } satisfies SavedDraft));
    } catch { /* Storage can be disabled or full; the current in-memory draft remains usable. */ }
  }, [step, tab, text, level, lang, data, source, edits, statusOverrides, done, answers, selectedQuestions, clientName, tone, msg, includeUnclearInExport]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  useEffect(() => {
    if (savedDraft?.data) showToast(t(savedDraft.lang || "en", "Draft restored after refresh"));
  // The saved snapshot is intentionally read once on initial mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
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
    retryAction.current = () => { void analyse(input, options); };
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
        throw new Error(apiFailure(lang, r.status, body.error));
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
      setError(message === "Failed to fetch" ? connectionFailure(lang) : message || t(lang, "Could not reach the analysis service."));
    } finally {
      setLoading(false);
    }
  }

  function go(s: Step) {
    setStep(s);
    top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function stopVoiceInput() {
    recognitionRef.current?.stop();
    recognitionRef.current = null;
    setListening(false);
  }

  function startVoiceInput() {
    setSpeechError("");
    const browser = window as BrowserWindow;
    const SpeechRecognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setSpeechError(t(lang, "Voice input is not supported in this browser."));
      return;
    }
    if (listening) return;
    try {
      const recognition = new SpeechRecognition();
      recognition.lang = SPEECH_LOCALES[voiceLanguage] || "en-IN";
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = event => {
        const transcript = Array.from({ length: event.results.length - event.resultIndex }, (_, index) =>
          event.results[event.resultIndex + index]?.[0]?.transcript || ""
        ).join(" ").trim();
        if (transcript) setText(previous => `${previous.trimEnd()}${previous.trim() ? " " : ""}${transcript}`.slice(0, MAX_CHARS));
      };
      recognition.onerror = event => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setSpeechError(t(lang, "Microphone access was denied. Allow microphone access and retry."));
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          setSpeechError(t(lang, "Voice input could not be completed. Please try again."));
        }
        setListening(false);
      };
      recognition.onend = () => { setListening(false); recognitionRef.current = null; };
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setSpeechError(t(lang, "Voice input could not be completed. Please try again."));
    }
  }

  function stopReading() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  function readAloud(value: string) {
    if (!("speechSynthesis" in window) || !value.trim()) {
      setSpeechError(t(lang, "Read-aloud is not supported in this browser."));
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(value);
    utterance.lang = SPEECH_LOCALES[lang] || "en-IN";
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeechError("");
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  async function createReviewLink() {
    if (!data) return;
    setShareWorking(true);
    setShareError("");
    setReviewLink("");
    try {
      const sharedAnalysis: Analysis = {
        ...data,
        sections: Object.fromEntries(Object.entries(data.sections).map(([key, items]) => [key, items.map(item => ({
          ...item,
          text: edits[item.id] ?? item.text,
          status: statusOverrides[item.id] ?? item.status,
        }))])),
      };
      const payload: ReviewShare = { v: 1, source, language: lang, level, analysis: sharedAnalysis };
      const token = await encodeShare(payload);
      const link = shareUrl("review", token);
      if (link.length > 45000) throw new Error(t(lang, "This review link is too long. Shorten the request and try again."));
      setReviewLink(link);
      try {
        await navigator.clipboard.writeText(link);
        showToast(t(lang, "Client review link copied"));
      } catch {
        setShareError(t(lang, "Copy was blocked by the browser. Select the link below and copy it manually."));
      }
    } catch (e) {
      setShareError((e as Error).message || t(lang, "Could not create the client review link. Please try again."));
    } finally {
      setShareWorking(false);
    }
  }

  function importClientResponse(response: ReviewResponse) {
    if (!isReviewResponse(response)) return;
    setSource(response.review.source);
    setText(response.review.source);
    setLang(response.review.language);
    setLevel(response.review.level || "standard");
    setData(response.review.analysis);
    setEdits({});
    setStatusOverrides({});
    setDone({});
    setAnswers(response.answers);
    setClientApproval(response.approved);
    setClientComment(response.comment);
    initQuestionSelection(response.review.analysis);
    setMsg(response.review.analysis.client_message);
    setTab("brief");
    setStep("send");
    setShareRoute(null);
    setShareLoading(false);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    showToast(t(response.review.language, "Client response imported. Review answers before updating the brief."));
  }

  function clearAll() {
    stopVoiceInput();
    stopReading();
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
    setShareError("");
    setReviewLink("");
    setClientApproval(null);
    setClientComment("");
    try { sessionStorage.removeItem(DRAFT_KEY); } catch { /* Clearing the visible draft still succeeds. */ }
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
    retryAction.current = () => { void askAssistant(q); };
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
      if (!r.ok) throw new Error(apiFailure(lang, r.status, body.error));
      setAssistantAnswer({ ...body, question: q });
      setAssistantHistory(h =>
        [...h, { role: "user" as const, content: q }, { role: "assistant" as const, content: body.explanation }].slice(-8)
      );
    } catch (e) {
      const message = (e as Error).message || "";
      setAssistantError(message === "Failed to fetch" ? connectionFailure(lang) : message || t(lang, "The explanation service is unavailable."));
    } finally {
      setAssistantLoading(false);
    }
  }

  async function refreshSuggestions(extraText = "") {
    if (!data) return;
    retryAction.current = () => { void refreshSuggestions(extraText); };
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
        throw new Error(apiFailure(lang, r.status, body.error));
      }
      const body = await r.json();
      if (Array.isArray(body.suggestions)) {
        setData(prev => (prev ? { ...prev, build_suggestions: body.suggestions } : prev));
        showToast(t(lang, "Updated build suggestions"));
      }
    } catch (e) {
      const message = (e as Error).message || "";
      setError(message === "Failed to fetch" ? connectionFailure(lang) : message || t(lang, "Could not refresh suggestions."));
    } finally {
      setSuggestLoading(false);
    }
  }

  async function reconcileAnswers() {
    if (!data) return;
    retryAction.current = () => { void reconcileAnswers(); };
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
      if (!r.ok) throw new Error(apiFailure(lang, r.status, body.error));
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
      setError(message === "Failed to fetch" ? connectionFailure(lang) : message || t(lang, "Could not update brief from answers."));
    } finally {
      setReconcileLoading(false);
    }
  }

  async function redraftMessage() {
    if (!data) return;
    retryAction.current = () => { void redraftMessage(); };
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
      if (!r.ok) throw new Error(apiFailure(lang, r.status, body.error));
      setMsg(body.message);
      showToast(t(lang, "Drafted client message"));
    } catch (e) {
      const message = (e as Error).message || "";
      setError(message === "Failed to fetch" ? connectionFailure(lang) : message || t(lang, "Could not draft message."));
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

  const confirmedBriefItems = useMemo(() => {
    if (!data) return [];
    return SECTION_KEYS.flatMap(([key]) =>
      (data.sections[key] ?? [])
        .filter(item => (statusOverrides[item.id] ?? item.status) === "confirmed")
        .map(item => ({ id: item.id, text: edits[item.id] ?? item.text }))
    );
  }, [data, statusOverrides, edits]);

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

  if (shareLoading) return <main className="client-review-page"><p className="state">{t(lang, "Opening client review…")}</p></main>;
  if (shareRoute) return <ClientReviewPage kind={shareRoute.kind} payload={shareRoute.payload} onImport={importClientResponse} />;
  if (shareError && readShareHash()) {
    return <main className="client-review-page"><section className="card pad"><h1>{t(lang, "Review link unavailable")}</h1><p className="err-inline" role="alert">{shareError}</p><a className="ghost" href="/">{t(lang, "Open BriefReady")}</a></section></main>;
  }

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
            </span>
          </a>

          <nav className="steps" aria-label={t(lang, "Progress")}>
            {STEPS.map(([s, l], n) => {
              const isDone = !!data && STEPS.findIndex(([key]) => key === s) < STEPS.findIndex(([key]) => key === step);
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

      {step !== "send" && <aside className="agent-sidebar" aria-labelledby="assistant-title">
        <div className="ask-mascot-stage">
          <span className="ask-mascot-shadow" aria-hidden="true" />
          <button
            type="button"
            className={`ask-mascot${assistantLoading ? " is-thinking" : assistantAnswer ? " is-happy" : ""}`}
            aria-label={t(lang, "Ask me")}
            title={t(lang, "Ask me")}
            onClick={() => assistantInputRef.current?.focus()}
          >
            <svg viewBox="0 0 144 120" aria-hidden="true" focusable="false">
              <defs>
                <linearGradient id="askMascotShell" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#fafdff" />
                  <stop offset="1" stopColor="#cfe7ff" />
                </linearGradient>
                <linearGradient id="askMascotFace" x1="0" y1="0" x2="0.9" y2="1">
                  <stop offset="0" stopColor="#ffffff" />
                  <stop offset="1" stopColor="#eaf5ff" />
                </linearGradient>
              </defs>
              <path className="mascot-antenna" d="M72 20V10" />
              <circle className="mascot-antenna-tip" cx="72" cy="8" r="6" />
              <rect className="mascot-ear" x="12" y="49" width="17" height="28" rx="8" />
              <rect className="mascot-ear" x="115" y="49" width="17" height="28" rx="8" />
              <rect className="mascot-shell" x="25" y="22" width="94" height="76" rx="26" fill="url(#askMascotShell)" />
              <rect className="mascot-face" x="34" y="31" width="76" height="58" rx="20" fill="url(#askMascotFace)" />
              <ellipse className="mascot-eye" cx="56" cy="56" rx="6.5" ry="8" />
              <ellipse className="mascot-eye" cx="88" cy="56" rx="6.5" ry="8" />
              <circle className="mascot-eye-shine" cx="58" cy="53" r="2" />
              <circle className="mascot-eye-shine" cx="90" cy="53" r="2" />
              <path className="mascot-smile" d="M61 70c3.2 5 7 7.5 11 7.5s7.8-2.5 11-7.5" />
              <circle className="mascot-cheek" cx="43" cy="67" r="3.5" />
              <circle className="mascot-cheek" cx="101" cy="67" r="3.5" />
              <path className="mascot-badge" d="M63 98h18l-3 8H66z" />
            </svg>
          </button>
        </div>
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
              ref={assistantInputRef}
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
              <button type="button" className="link" onClick={speaking ? stopReading : () => readAloud(assistantAnswer.explanation)}>{speaking ? t(lang, "Stop reading") : `🔊 ${t(lang, "Read this section aloud")}`}</button>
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
      </aside>}

      <main id="main" ref={top} className={step === "send" ? "send-page" : undefined}>
        <div className="live" aria-live="polite">
          {speechError && <p className="err-inline" role="alert">{speechError}</p>}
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
            <button className="ghost" onClick={() => retryAction.current()}>
              {t(lang, "Retry")}
            </button>
          </div>
        )}

        {step === "paste" && (
          <section className="hero hero-landing" aria-labelledby="h-in">
            <div className="landing-intro">
              <div className="landing-copy">
                <h1 id="h-in">
                  <span>{t(lang, "Turn a messy request into a clear brief")}</span>
                </h1>
                <p className="landing-typed-line"><span>{t(lang, "Clear scopes. Confident starts.")}</span></p>
                <p className="landing-description">
                  {t(lang, "Turn emails, chats, and meeting notes into a clear, editable brief. Review confirmed details, unclear wording, missing decisions, and questions to ask your client.")}
                </p>
                <button
                  type="button"
                  className="primary landing-cta"
                  onClick={() => document.getElementById("composer")?.scrollIntoView({ behavior: "smooth", block: "center" })}
                >
                  {t(lang, "Start with a request")} <span aria-hidden="true">↓</span>
                </button>
                <p className="landing-caption">{t(lang, "Project request")}</p>
              </div>

              <div className="landing-visual" aria-label="BriefReady turns a request into an organized brief">
                <div className="landing-visual-glow" />
                <div className="landing-orbit landing-orbit-one" />
                <div className="landing-orbit landing-orbit-two" />
                <div className="landing-flow-card">
                  <div className="landing-flow-head"><span className="landing-dot" /> {t(lang, "Project request")}</div>
                  <div className="landing-quote-lines"><i /><i /><i /><i /></div>
                  <div className="landing-flow-arrow"><span /></div>
                  <div className="landing-brief-label">{t(lang, "Your compiled brief")}</div>
                  <div className="landing-flow-pills">
                    <span>{t(lang, "Goal")}</span><span>{t(lang, "Requirements")}</span><span>{t(lang, "Missing decisions")}</span>
                  </div>
                  <div className="landing-flow-footer"><span>01</span><i /><span>02</span><i /><span>03</span></div>
                </div>
                <span className="landing-float landing-float-a">{t(lang, "Confirmed")}</span>
                <span className="landing-float landing-float-b">{t(lang, "Unclear")}</span>
              </div>
            </div>
            <div className="landing-workflow" aria-label="Three steps: paste, review, send">
              <span><b>01</b> {t(lang, "Project request")}</span><i />
              <span><b>02</b> {t(lang, "Brief")}</span><i />
              <span><b>03</b> {t(lang, "Questions for the client")}</span>
            </div>
            <div id="composer" className="card pad composer">
              <div className="composer-head">
                <label htmlFor="req" className="lab">
                  {t(lang, "Project request")}
                </label>
                <div className="voice-tools">
                  <label className="sr" htmlFor="voice-language">{t(lang, "Voice language")}</label>
                  <select id="voice-language" value={voiceLanguage} onChange={event => setVoiceLanguage(event.target.value)}>
                    <option value="en">English</option><option value="hi">हिन्दी</option><option value="ta">தமிழ்</option><option value="te">తెలుగు</option><option value="ml">മലയാളം</option><option value="kn">ಕನ್ನಡ</option><option value="bn">বাংলা</option>
                  </select>
                  <button
                    type="button"
                    className="primary voice-btn"
                    onClick={listening ? stopVoiceInput : startVoiceInput}
                    disabled={loading}
                    aria-label={listening ? t(lang, "Stop voice input") : t(lang, "Speak")}
                    title={listening ? t(lang, "Stop voice input") : t(lang, "Speak")}
                  >
                    {listening ? `■ ${t(lang, "Stop voice input")}` : <><span aria-hidden="true">🎙</span><span>{t(lang, "Speak")}</span></>}
                  </button>
                </div>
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
                <button className="primary voice-btn listen-btn" type="button" onClick={speaking ? stopReading : () => readAloud(fullBrief(false))}>
                  {speaking ? t(lang, "Stop reading") : `🔊 ${t(lang, "Read brief aloud")}`}
                </button>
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
                                className="link section-action"
                                onClick={() => {
                                  setAddingSection(addingSection === k ? null : k);
                                  setNewItemText("");
                                }}
                              >
                                + {t(lang, "Add")}
                              </button>
                              <button type="button" className="link section-action" onClick={() => copy(label, sectionText(k, label))}>
                                {t(lang, "Copy")}
                              </button>
                              <button type="button" className="link section-action" title={t(lang, "Read this section aloud")} aria-label={t(lang, "Read this section aloud")} onClick={() => readAloud(items.map(item => `${statusOf(item)}. ${val(item)}. ${item.quote ? `${item.quote}.` : ""}`).join(" "))}>🔊</button>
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
                          <button type="button" className="link" title={t(lang, "Read this section aloud")} aria-label={t(lang, "Read this section aloud")} onClick={() => readAloud(`${g.term}. ${g.expansion}. ${g.explanation}`)}>🔊</button>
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
            {clientApproval !== null && <p className={clientApproval ? "success-note" : "mode-note"} role="status">{clientApproval ? t(lang, "Client approved the brief") : t(lang, "Approval not given")}{clientComment ? ` · ${clientComment}` : ""}</p>}

            <div className="grid2 send-grid">
              <section className="card pad" aria-labelledby="qh">
                <div className="ch">
                  <div>
                    <h2 id="qh">{t(lang, "Questions for the client")} <span className="sug">{data.client_questions.length} {t(lang, "open")}</span></h2>
                    <p className="muted small-note">{t(lang, "Anyone with the link can read this brief. Only share it with the intended client.")}</p>
                  </div>
                  <button type="button" className="primary" onClick={createReviewLink} disabled={shareWorking}>
                    {shareWorking ? t(lang, "Preparing response…") : t(lang, "Create client review link")}
                  </button>
                </div>

                {shareError && <p className="err-inline" role="alert">{shareError}</p>}
                {reviewLink && <label className="client-response-link"><strong>{t(lang, "Client review link copied")}</strong><textarea readOnly rows={3} value={reviewLink} onFocus={event => event.currentTarget.select()} /></label>}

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

                <section className="card pad confirmed-items-card" aria-labelledby="confirmed-items-title">
                  <h2 id="confirmed-items-title">{t(lang, "Confirmed brief items")} <span className="count-pill">{confirmedBriefItems.length}</span></h2>
                  {confirmedBriefItems.length ? (
                    <ul>{confirmedBriefItems.map(item => <li key={item.id}>{item.text}</li>)}</ul>
                  ) : <p className="muted">{t(lang, "No confirmed brief items yet.")}</p>}
                </section>

              </div>
            </div>

            <div className="nav">
              <button className="ghost" onClick={() => go("review")}>
                {t(lang, "← Back to review")}
              </button>
              <button className="primary" onClick={() => go("compiled")}>
                {t(lang, "View compiled brief →")}
              </button>
            </div>
          </>
        )}

        {step === "compiled" && data && (
          <>
            <div className="send-head compiled-head">
              <div>
                <h1 className="h1s">{t(lang, "Your compiled brief")}</h1>
                <p className="muted">{t(lang, "Review the final brief, then copy or download it to share.")}</p>
              </div>
              <label className="toggle-inline">
                <input
                  type="checkbox"
                  checked={includeUnclearInExport}
                  onChange={e => setIncludeUnclearInExport(e.target.checked)}
                />
                <span>{t(lang, "Include unclear")}</span>
              </label>
            </div>
            <section className="card pad compiled-page-card" aria-label={t(lang, "Your compiled brief")}>
              <pre className="brief-preview compiled-preview">{fullBrief(false)}</pre>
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
            <div className="nav">
              <button className="ghost" onClick={() => go("send")}>
                {t(lang, "← Back to Send")}
              </button>
              <button className="ghost" onClick={clearAll}>
                {t(lang, "Start a new request")}
              </button>
            </div>
          </>
        )}
      </main>


    </>
  );
}
