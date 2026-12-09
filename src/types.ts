export type Status = "confirmed" | "unclear" | "missing";

export type Item = {
  id: string;
  text: string;
  quote: string;
  status: Status;
  source: "stated" | "inferred";
  start?: number;
  end?: number;
};

export type Analysis = {
  sections: Record<string, Item[]>;
  unclear: { phrase: string; quote: string; why_unclear: string; possible_meanings: string[] }[];
  missing_decisions: { topic: string; why_it_matters: string; priority: "High" | "Medium" | "Low" }[];
  conflicts: { a_quote: string; b_quote: string; explanation: string }[];
  deliverables: { item: string; source: "stated" | "inferred"; quote?: string }[];
  client_questions: { id: string; question: string; priority: "High" | "Medium" | "Low"; resolves: string }[];
  glossary: { term: string; expansion: string; explanation: string }[];
  build_suggestions: { name: string; url: string; reason: string; detail: string }[];
  client_message: string;
  meta: { model: string; quote_lock_rejected: number; fallback_used: boolean; language?: string; warning?: string };
};

export type HealthInfo = {
  ok: boolean;
  provider: string;
  mode: string;
  model: string;
  aiEnabled: boolean;
  baseUrl?: string;
  endpoints?: string[];
};

export const SECTION_KEYS: [string, string][] = [
  ["goal", "Goal"],
  ["deliverables", "Deliverables"],
  ["requirements", "Requirements"],
  ["features", "Features"],
  ["rules", "Rules"],
  ["constraints", "Constraints"],
  ["dates", "Dates"],
  ["responsibilities", "Responsibilities"],
  ["definition_of_done", "Definition of done"],
];
