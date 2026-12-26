export const ENGINE_VERSION = '1';
export const PROMPT_VERSION = '1';

export interface Framework {
  version: string; basis: string;
  categories: { id: string; name: string; weight: number; asks: string; low: string; high: string; needs?: string[] }[];
  bands: string;
  verdicts: { strong: number; promising: number };
  gates: { id: string; category?: string; below?: number; cap: number; says: string }[];
  unsupportedCap: number;
  levels: { interesting: number; emotionally_compelling: number; highly_engaging: number };
  personalMax: number;
  momentTypes: { id: string; is: string; not: string }[];
  hookTypes: string[];
  structures: string[];
}
export interface Platform { id: string; name: string; length: { min: number; ideal: [number, number]; max: number }; aspect: string; emphasis: Record<string, number>; advice: string }
export interface Platforms { version: string; platforms: Platform[] }

export const CAPTION_STYLES = ['chunky', 'arcade', 'karaoke', 'clean', 'none'] as const;
export const ACTIONS = ['trim', 'cut_pause', 'captions', 'zoom', 'reorder', 'text_overlay', 'sound', 'reframe', 'speed'] as const;

/** What the judge answers, before any of it is trusted. */
export interface Judgement {
  first: string; last: string;
  moment_type: string; hook_type: string; structure: string;
  needs_missing_context: boolean; missing_context: string | null; context_id: string | null;
  only_loud: boolean; only_controversy: boolean;
  interest: number;
  scores: Record<string, { score: number; reason: string; evidence: string[] }>;
  why_selected: string; why_shareable: string; why_hook: string;
  weaknesses: string[];
  improvements: { action: string; what: string; at: string | null }[];
  hook_text: string; title: string;
  captions: { style: string; emphasis: string[]; why: string };
}

export interface CategoryScore { score: number | null; reason: string; evidence: string[]; weight: number }
export type Level = 'interesting' | 'emotionally_compelling' | 'highly_engaging' | 'viral_potential';
export type Verdict = 'strong' | 'promising' | 'not_recommended';

export interface Moment {
  start: number; end: number;
  verdict: Verdict;
  baseScore: number;
  confidence: number; confidenceLevel: 'low' | 'medium' | 'high'; confidenceReasons: string[];
  scores: Record<string, CategoryScore>;
  features: { moment_type: string; hook_type: string; structure: string; caption_style: string; length: string };
  body: {
    title: string; transcript: string;
    visualEvidence: { id: string; t: number; what: string }[];
    audioEvidence: { id: string; t: number; what: string }[];
    contentCategory: string;
    levels: Level[]; interest: number;
    gates: { id: string; says: string }[];
    why: { selected: string; shareable: string; hook: string };
    weaknesses: string[];
    improvements: { action: string; what: string; t: number | null }[];
    hook: { text: string; type: string };
    captions: { style: string; emphasis: string[]; why: string };
    missingContext: string | null;
    platforms: { id: string; name: string; score: number; note: string }[];
    recommendedPlatform: { id: string; why: string };
    position: 'left' | 'centre' | 'right' | null;
    pauses: { start: number; end: number }[];
    checks: string[];
  };
}
export type RunResult = 'strong_moments' | 'promising_only' | 'no_strong_moments' | 'insufficient_evidence';
