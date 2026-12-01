import { QuizSettingsConfigSchema, type QuizSettingsConfig, type QuizSettingsPatch } from '@studyforge/contracts';

export const DEFAULT_QUIZ_SETTINGS: QuizSettingsConfig = QuizSettingsConfigSchema.parse({});

const MODE_TAG_RE = /\[mode:(?:exam|practice)\]\s*/g;
const SETTINGS_TAG_START = '[settings:';

/** Find `[settings:{...}]` ranges safely with balanced braces so stray brackets in user text stay intact. */
function findSettingsTagSpans(description: string): Array<{ start: number; end: number; json: string }> {
  const spans: Array<{ start: number; end: number; json: string }> = [];
  let searchFrom = 0;

  while (searchFrom < description.length) {
    const tagStart = description.indexOf(SETTINGS_TAG_START, searchFrom);
    if (tagStart === -1) break;

    const jsonStart = tagStart + SETTINGS_TAG_START.length;
    if (description[jsonStart] !== '{') {
      searchFrom = jsonStart;
      continue;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;
    let jsonEnd = -1;

    for (let i = jsonStart; i < description.length; i++) {
      const ch = description[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          jsonEnd = i;
          break;
        }
      }
    }

    if (jsonEnd !== -1 && description[jsonEnd + 1] === ']') {
      const json = description.slice(jsonStart, jsonEnd + 1);
      let end = jsonEnd + 2;
      while (end < description.length && /\s/.test(description[end])) end++;
      spans.push({ start: tagStart, end, json });
      searchFrom = end;
    } else {
      searchFrom = jsonStart;
    }
  }

  return spans;
}

function sanitizePartialSettings(raw: unknown): QuizSettingsPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const rec = raw as Record<string, unknown>;
  const out: QuizSettingsPatch = {};
  if (typeof rec.shuffleQuestions === 'boolean') out.shuffleQuestions = rec.shuffleQuestions;
  if (typeof rec.shuffleOptions === 'boolean') out.shuffleOptions = rec.shuffleOptions;
  if (typeof rec.examSecurity === 'boolean') out.examSecurity = rec.examSecurity;
  if (
    typeof rec.antiCheatMaxViolations === 'number' &&
    Number.isInteger(rec.antiCheatMaxViolations) &&
    rec.antiCheatMaxViolations >= 0 &&
    rec.antiCheatMaxViolations <= 20
  ) {
    out.antiCheatMaxViolations = rec.antiCheatMaxViolations;
  }
  if (
    typeof rec.passingScore === 'number' &&
    Number.isInteger(rec.passingScore) &&
    rec.passingScore >= 10 &&
    rec.passingScore <= 100
  ) {
    out.passingScore = rec.passingScore;
  }
  if (typeof rec.showInstantExplanation === 'boolean') {
    out.showInstantExplanation = rec.showInstantExplanation;
  }
  return out;
}

export function parseQuizMode(description?: string | null): 'exam' | 'practice' {
  return description?.includes('[mode:practice]') ? 'practice' : 'exam';
}

export function parseQuizSettings(description?: string | null): QuizSettingsConfig {
  if (!description) return { ...DEFAULT_QUIZ_SETTINGS };
  const spans = findSettingsTagSpans(description);
  let merged: QuizSettingsConfig = { ...DEFAULT_QUIZ_SETTINGS };
  for (const span of spans) {
    try {
      const parsed = JSON.parse(span.json);
      merged = { ...merged, ...sanitizePartialSettings(parsed) };
    } catch {
      // Ignore malformed settings tag and retain defaults for affected keys.
    }
  }
  return merged;
}

export function stripQuizMetadata(description?: string | null): string {
  if (!description) return '';
  const spans = findSettingsTagSpans(description);
  let withoutSettings = '';
  let cursor = 0;
  for (const span of spans) {
    withoutSettings += description.slice(cursor, span.start);
    cursor = span.end;
  }
  withoutSettings += description.slice(cursor);
  return withoutSettings.replace(MODE_TAG_RE, '').trim();
}

export function areDefaultQuizSettings(settings: QuizSettingsConfig): boolean {
  return (
    settings.shuffleQuestions === DEFAULT_QUIZ_SETTINGS.shuffleQuestions &&
    settings.shuffleOptions === DEFAULT_QUIZ_SETTINGS.shuffleOptions &&
    settings.examSecurity === DEFAULT_QUIZ_SETTINGS.examSecurity &&
    settings.antiCheatMaxViolations === DEFAULT_QUIZ_SETTINGS.antiCheatMaxViolations &&
    settings.passingScore === DEFAULT_QUIZ_SETTINGS.passingScore &&
    settings.showInstantExplanation === DEFAULT_QUIZ_SETTINGS.showInstantExplanation
  );
}

/**
 * Serialize quiz mode + QuizSettingsConfig + clean description into Quiz.description.
 * Preserves backward compatibility with `[mode:practice]` checks and existing rows.
 */
export function buildQuizDescription(params: {
  existingDescription?: string | null;
  description?: string;
  mode?: 'exam' | 'practice';
  quizSettings?: QuizSettingsPatch;
}): string {
  const existingMode = parseQuizMode(params.existingDescription);
  const existingSettings = parseQuizSettings(params.existingDescription);

  const incomingDesc = params.description;
  const incomingHasPractice = incomingDesc?.includes('[mode:practice]') ?? false;
  const incomingHasExam = incomingDesc?.includes('[mode:exam]') ?? false;

  const nextMode: 'exam' | 'practice' =
    params.mode ??
    (incomingHasPractice ? 'practice' : incomingHasExam ? 'exam' : existingMode);

  const incomingSettings =
    incomingDesc !== undefined && findSettingsTagSpans(incomingDesc).length > 0
      ? parseQuizSettings(incomingDesc)
      : undefined;

  const nextSettings: QuizSettingsConfig = QuizSettingsConfigSchema.parse({
    ...existingSettings,
    ...(incomingSettings ?? {}),
    ...(params.quizSettings ?? {}),
  });

  const cleanDesc = stripQuizMetadata(
    incomingDesc !== undefined ? incomingDesc : params.existingDescription
  );

  const parts: string[] = [];
  if (nextMode === 'practice') parts.push('[mode:practice]');
  if (!areDefaultQuizSettings(nextSettings)) {
    parts.push(`[settings:${JSON.stringify(nextSettings)}]`);
  }
  if (cleanDesc) parts.push(cleanDesc);
  return parts.join(' ');
}
