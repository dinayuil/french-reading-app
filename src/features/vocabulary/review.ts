import type { VocabularyEntry, VocabularyReview } from '../../types/progress';
import { isIntegerNonNegative, isIsoDateString, isRecord } from '../data/validation';

export type VocabularyReviewRating = 'known' | 'unknown';

const KNOWN_INTERVAL_DAYS = [1, 3, 7, 14, 30, 60];
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

function nextKnownStreak(previous: VocabularyReview | undefined): number {
  return Math.min((previous?.knownStreak ?? 0) + 1, KNOWN_INTERVAL_DAYS.length);
}

export function vocabularyReviewInterval(
  previous: VocabularyReview | undefined,
  rating: VocabularyReviewRating,
): { amount: number; unit: 'day' | 'minute' } {
  return rating === 'known'
    ? { amount: KNOWN_INTERVAL_DAYS[nextKnownStreak(previous) - 1], unit: 'day' }
    : { amount: 10, unit: 'minute' };
}

export function normalizeVocabularyReview(value: unknown): VocabularyReview | undefined {
  if (!isRecord(value)) return undefined;
  const { lastReviewedAt, dueAt, knownStreak } = value;
  if (
    !isIsoDateString(lastReviewedAt) ||
    !isIsoDateString(dueAt) ||
    dueAt <= lastReviewedAt ||
    !isIntegerNonNegative(knownStreak)
  ) {
    return undefined;
  }
  return { lastReviewedAt, dueAt, knownStreak };
}

export function scheduleVocabularyReview(
  previous: VocabularyReview | undefined,
  rating: VocabularyReviewRating,
  now: number,
): VocabularyReview {
  const { amount, unit } = vocabularyReviewInterval(previous, rating);
  const delayMs = amount * (unit === 'day' ? DAY_MS : MINUTE_MS);
  return {
    lastReviewedAt: new Date(now).toISOString(),
    dueAt: new Date(now + delayMs).toISOString(),
    knownStreak: rating === 'known' ? nextKnownStreak(previous) : 0,
  };
}

export function isVocabularyReviewDue(entry: VocabularyEntry, now: number): boolean {
  return entry.deletedAt === undefined &&
    (!entry.review || Date.parse(entry.review.dueAt) <= now);
}

function dueOrder(entry: VocabularyEntry): number {
  return entry.review ? Date.parse(entry.review.dueAt) : Number.MAX_VALUE;
}

export function getVocabularyReviewQueue(
  entries: readonly VocabularyEntry[],
  now: number,
): VocabularyEntry[] {
  return entries
    .filter((entry) => isVocabularyReviewDue(entry, now))
    .sort((left, right) => dueOrder(left) - dueOrder(right));
}

/** Merge review progress independently from edits to the word or its translation. */
export function mergeVocabularyReviews(
  left: VocabularyReview | undefined,
  right: VocabularyReview | undefined,
): VocabularyReview | undefined {
  if (!left || !right) return left ?? right;
  if (left.lastReviewedAt !== right.lastReviewedAt) {
    return left.lastReviewedAt > right.lastReviewedAt ? left : right;
  }
  if (left.dueAt !== right.dueAt) return left.dueAt < right.dueAt ? left : right;
  return left.knownStreak <= right.knownStreak ? left : right;
}
