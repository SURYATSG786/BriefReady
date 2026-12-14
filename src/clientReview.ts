import type { Analysis } from "./types";
import { SECTION_KEYS } from "./types";

const MAX_TOKEN_LENGTH = 100_000;
const MAX_DECOMPRESSED_BYTES = 500_000;

export type ReviewShare = {
  v: 1;
  source: string;
  language: string;
  level: string;
  analysis: Analysis;
};

export type ReviewResponse = {
  v: 1;
  review: ReviewShare;
  answers: Record<string, string>;
  approved: boolean;
  comment: string;
  submittedAt: string;
};

export type ShareRoute =
  | { kind: "review"; payload: ReviewShare }
  | { kind: "response"; payload: ReviewResponse };

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function compress(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function decompress(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new Error("This browser cannot open compressed review links.");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.length;
    if (total > MAX_DECOMPRESSED_BYTES) {
      await reader.cancel();
      throw new Error("This review link is too large to open.");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

export async function encodeShare(payload: ReviewShare | ReviewResponse): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const packed = await compress(bytes);
  return `${packed ? "g" : "j"}${toBase64Url(packed || bytes)}`;
}

export async function decodeShare(token: string): Promise<ReviewShare | ReviewResponse> {
  if (!token || token.length > MAX_TOKEN_LENGTH) throw new Error("This review link is too large or incomplete.");
  const kind = token[0];
  let bytes = fromBase64Url(token.slice(1));
  if (kind === "g") bytes = await decompress(bytes);
  else if (kind !== "j") throw new Error("This review link is not valid.");
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as ReviewShare | ReviewResponse;
  if (!parsed || parsed.v !== 1) throw new Error("This review link is not valid.");
  return parsed;
}

export function shareUrl(kind: "review" | "response", token: string): string {
  const url = new URL(window.location.href);
  url.hash = `client-${kind}=${token}`;
  return url.toString();
}

export function isReviewShare(value: unknown): value is ReviewShare {
  const v = value as ReviewShare | null;
  if (!v || v.v !== 1 || typeof v.source !== "string" || v.source.length > 6000 ||
    !["en", "hi", "ta", "te", "ml", "kn", "bn"].includes(v.language) ||
    typeof v.level !== "string" || !v.analysis || typeof v.analysis !== "object") return false;
  const a = v.analysis as Analysis;
  if (!a.sections || typeof a.sections !== "object" || Array.isArray(a.sections) || !Array.isArray(a.client_questions) ||
    !Array.isArray(a.unclear) || !Array.isArray(a.missing_decisions) || !Array.isArray(a.conflicts) ||
    !Array.isArray(a.deliverables) || !Array.isArray(a.glossary) || !Array.isArray(a.build_suggestions) ||
    typeof a.client_message !== "string" || !a.meta || typeof a.meta !== "object") return false;
  for (const [key] of SECTION_KEYS) {
    const items = a.sections[key];
    if (!Array.isArray(items) || !items.every(item => item && typeof item.id === "string" &&
      typeof item.text === "string" && typeof item.quote === "string" &&
      ["confirmed", "unclear", "missing"].includes(item.status) && ["stated", "inferred"].includes(item.source))) return false;
  }
  return a.client_questions.every(question => question && typeof question.id === "string" &&
    typeof question.question === "string" && typeof question.resolves === "string");
}

export function isReviewResponse(value: unknown): value is ReviewResponse {
  const v = value as ReviewResponse | null;
  return !!v && v.v === 1 && isReviewShare(v.review) && !!v.answers && typeof v.answers === "object" && !Array.isArray(v.answers) &&
    Object.values(v.answers).every(answer => typeof answer === "string" && answer.length <= 6000) &&
    typeof v.approved === "boolean" && typeof v.comment === "string" && v.comment.length <= 6000;
}
