import { useState } from "react";
import type { Analysis } from "./types";
import { SECTION_KEYS } from "./types";
import { t, sectionTitle } from "./i18n";
import { encodeShare, shareUrl, type ReviewResponse, type ReviewShare } from "./clientReview";

export function ClientReviewPage({
  kind,
  payload,
  onImport,
}: {
  kind: "review" | "response";
  payload: ReviewShare | ReviewResponse;
  onImport: (response: ReviewResponse) => void;
}) {
  const review = kind === "review" ? payload as ReviewShare : (payload as ReviewResponse).review;
  const response = kind === "response" ? payload as ReviewResponse : null;
  const lang = review.language;
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [approved, setApproved] = useState(false);
  const [comment, setComment] = useState("");
  const [responseLink, setResponseLink] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const analysis = review.analysis as Analysis;

  async function createResponseLink() {
    setWorking(true);
    setError("");
    try {
      const value: ReviewResponse = {
        v: 1,
        review,
        answers,
        approved,
        comment: comment.trim(),
        submittedAt: new Date().toISOString(),
      };
      const token = await encodeShare(value);
      const link = shareUrl("response", token);
      if (link.length > 45000) throw new Error(t(lang, "This response link is too long to send. Shorten your answers and try again."));
      setResponseLink(link);
      try {
        await navigator.clipboard.writeText(link);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    } catch {
      setError(t(lang, "Could not create the response link. Please try again."));
    } finally {
      setWorking(false);
    }
  }

  const sharedContent = (
    <>
      <section className="card pad client-share-card">
        <h2>{t(lang, "Original request")}</h2>
        <blockquote className="client-original">{review.source}</blockquote>
      </section>

      <section className="card pad client-share-card">
        <h2>{t(lang, "Draft brief")}</h2>
        {SECTION_KEYS.map(([key, fallback]) => {
          const items = analysis.sections[key] || [];
          if (!items.length) return null;
          return (
            <div className="client-brief-section" key={key}>
              <h3>{sectionTitle(lang, key, fallback)}</h3>
              <ul>
                {items.map(item => (
                  <li key={item.id}>
                    <span>{item.text}</span>
                    {item.quote && <blockquote>“{item.quote}”</blockquote>}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {!SECTION_KEYS.some(([key]) => (analysis.sections[key] || []).length > 0) && (
          <p className="muted">{t(lang, "No brief details are available in this review link.")}</p>
        )}
      </section>
    </>
  );

  return (
    <>
      <header className="topbar">
        <div className="bar-in">
          <a className="brand" href="/" aria-label="BriefReady">
            <span className="logo" aria-hidden="true">B</span>
            <span className="brand-text"><strong>BriefReady</strong><small>{t(lang, "Client review")}</small></span>
          </a>
        </div>
      </header>
      <main className="client-review-page">
        <div className="client-review-heading">
          <span className="eyebrow">BriefReady · {kind === "review" ? t(lang, "Client review") : t(lang, "Client response")}</span>
          <h1>{kind === "review" ? t(lang, "Review this project brief") : t(lang, "Client response")}</h1>
          <p className="sub">
            {kind === "review"
              ? t(lang, "Check the draft, answer the open questions, and choose whether you approve it.")
              : t(lang, "Review the client’s answers and approval, then import them into your BriefReady draft.")}
          </p>
        </div>

        {kind === "review" ? (
          <>
            {sharedContent}
            <section className="card pad client-share-card">
              <div className="ch">
                <h2>{t(lang, "Questions for the client")}</h2>
                <span className="sug">{analysis.client_questions.length} {t(lang, "open")}</span>
              </div>
              {analysis.client_questions.length ? analysis.client_questions.map(question => (
                <label className="client-question" key={question.id}>
                  <span><strong>{question.resolves}:</strong> {question.question}</span>
                  <textarea
                    rows={3}
                    value={answers[question.id] || ""}
                    onChange={event => setAnswers(previous => ({ ...previous, [question.id]: event.target.value }))}
                    placeholder={t(lang, "Write your answer…")}
                  />
                </label>
              )) : <p className="muted">{t(lang, "There are no open questions. You can still approve the brief or leave a comment.")}</p>}
              <label className="client-approve">
                <input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)} />
                <span>{t(lang, "I approve this project brief")}</span>
              </label>
              <label className="client-question">
                <span>{t(lang, "Comment or requested changes (optional)")}</span>
                <textarea rows={3} value={comment} onChange={event => setComment(event.target.value)} placeholder={t(lang, "Add a comment…")} />
              </label>
              <div className="client-review-actions">
                <button className="primary" type="button" onClick={createResponseLink} disabled={working || (!approved && !comment.trim() && !Object.values(answers).some(value => value.trim()))}>
                  {working ? t(lang, "Preparing response…") : t(lang, "Create response link")}
                </button>
              </div>
              <p className="muted small-note">{t(lang, "A link contains the shared brief and your response. Send the response link back to the person who shared this review.")}</p>
              {error && <p className="err-inline" role="alert">{error}</p>}
              {responseLink && (
                <div className="client-response-link" role="status">
                  <strong>{copied ? t(lang, "Response link copied") : t(lang, "Copy this response link and send it back")}</strong>
                  <textarea readOnly rows={3} value={responseLink} onFocus={event => event.currentTarget.select()} />
                  <button className="ghost" type="button" onClick={async () => {
                    try { await navigator.clipboard.writeText(responseLink); setCopied(true); }
                    catch { setCopied(false); }
                  }}>{t(lang, "Copy response link")}</button>
                </div>
              )}
            </section>
          </>
        ) : (
          <>
            {sharedContent}
            <section className="card pad client-share-card">
              <h2>{response?.approved ? t(lang, "Client approved the brief") : t(lang, "Approval not given")}</h2>
              <div className="client-answer-list">
                {analysis.client_questions.map(question => (
                  <div className="client-answer-row" key={question.id}>
                    <strong>{question.resolves}: {question.question}</strong>
                    <p>{response?.answers[question.id]?.trim() || t(lang, "No answer provided")}</p>
                  </div>
                ))}
              </div>
              {response?.comment && <p className="client-comment"><strong>{t(lang, "Client comment")}: </strong>{response.comment}</p>}
              <button className="primary" type="button" onClick={() => response && onImport(response)}>
                {t(lang, "Import answers into BriefReady")}
              </button>
              <p className="muted small-note">{t(lang, "Answers are added to your open client questions. Review them before updating the brief.")}</p>
            </section>
          </>
        )}
      </main>
      <footer className="foot">{t(lang, "BriefReady client review")}</footer>
    </>
  );
}
