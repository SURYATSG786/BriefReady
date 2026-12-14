# BriefReady

BriefReady turns a client request into a clear, editable project brief. It separates confirmed details from vague wording and missing decisions, keeps confirmed items tied to exact source quotes, and helps the team get client answers before work begins.

**Live app:** https://brief-ready-alpha-virid.vercel.app/
**Repository:** https://github.com/SURYATSG786/BriefReady
**Team:** HazelNut Coffee

## Main workflow

1. Paste or dictate a request written in English, Hindi, Tamil, Telugu, Malayalam, Kannada, or Bengali.
2. Choose the output language and explanation level. BriefReady analyzes the request and preserves its original quotes.
3. Edit the structured brief, review unclear wording and missing decisions, and check the deliverables list.
4. Ask me explains terms and questions using the current brief as context. Text-to-speech can read the brief and explanations.
5. Send questions to the client, import a client review response link, and reconcile the answers into the brief.
6. Copy or download the brief and client message.

## Round 3 improvements

- **Multilingual incoming requests:** Gemini reads requests in the supported languages and writes the structured output in the selected language. Quote-Lock checks source quotes against the original text.
- **Voice input and read-aloud:** Dictation uses the browser Web Speech recognition API. Read-aloud uses browser speech synthesis. Availability and voice quality depend on the browser and its language voices; the user must allow microphone access for dictation.
- **Shareable client review:** The client can review the original request and structured brief, answer open questions, approve the draft, and add a comment. BriefReady returns a response link that the owner opens and imports before reconciling answers.

## Run locally

Requires Node.js 20.19+ or 22.12+.

1. Install packages with `npm install`.
2. Copy `.env.example` to `.env` and set `GEMINI_API_KEY` to a key from Google AI Studio. `GEMINI_MODEL` is optional. Never commit `.env`.
3. For development, run `npm run api` in one terminal and `npm run dev` in another. Open the Vite URL printed by the dev server.
4. For a production-like local run, use `npm start`, then open `http://localhost:8000`.

Gemini is the only language-model provider. Analysis, explanation, message drafting, resource refresh, and answer reconciliation require a live Gemini API key. Errors are shown with a retry action; BriefReady does not replace unavailable AI with mock or local answers. The API key stays on the server.

## Architecture

- **Frontend:** React 18, TypeScript, Vite.
- **API:** Node.js routes for health, analysis, explanation, answer reconciliation, client-message drafting, and resource suggestions.
- **AI:** Gemini generate-content API, called only from the server. Structured outputs are validated and confirmed claims are checked against exact source text.
- **Hosting:** Vercel static frontend and serverless API route (`api/[...path].mjs`). Set `GEMINI_API_KEY` and optional `GEMINI_MODEL` in Vercel project environment variables.
- **Draft recovery:** Current-tab `sessionStorage` restores work after a refresh. Clear starts a new request and removes the current-tab draft.
- **Client review links:** Review data and responses are gzip-compressed and carried in the URL fragment. They are not uploaded to a BriefReady database. Anyone with a link can read its brief; share only with the intended client. The client must return their response link to the owner. Approval is client-reported, not a verified electronic signature.

## Verification

`npm run build` runs the TypeScript check and creates the production bundle.

The Round 3 verification included:

- Production TypeScript/Vite build.
- Live `/api/health` check with Gemini enabled.
- Real English-source-to-Tamil-output analysis and Tamil-source-to-English-output analysis; original source quotes remained present.
- Real Ask me explanation and labeled flow response.
- Real client-answer reconciliation into the brief.
- Browser flow: generate review link, open it in a separate tab, submit answers and approval, return/open the response link, import the answers, and reconcile them.
- Browser refresh restored the in-progress draft and answers.
- Retry after a transient Gemini service error successfully repeated the failed reconciliation.
- App browser used for UI verification does not expose Web Speech APIs. Dictation and speech playback therefore require verification in a supported browser with microphone permission. Unsupported-browser handling is included.

## Known limits

- Temporary Gemini network or capacity errors are retried up to four times on the configured Gemini model. If Gemini remains unavailable, the app reports it and keeps the draft available for retry. No mock response is used.
- Speech recognition is not available in every browser and usually requires microphone permission. Speech playback depends on installed browser/system voices.
- Client review approval is an ordinary response, not identity verification or a signed contract. The share link contains the project request and brief in its fragment; it is intentionally readable by anyone it is shared with.
- The client response returns as a link that the owner imports; this build does not retain shared reviews on a server or send email automatically.

## Roadmap

1. Add optional, access-controlled server-side review records for short, revocable links and automatic response delivery.
2. Expand browser/device testing for speech recognition and text-to-speech across all supported languages.
3. Add reusable client workspaces with review history, version comparison, and an approval audit trail.
