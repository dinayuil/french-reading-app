import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import '../styles/vocabulary-review.css';

export interface VocabularyReviewEntry {
  id: string;
  term: string;
  translation: string;
  context: string;
}

export interface VocabularyReviewSummaryProps {
  dueCount: number;
  nextDueLabel: string | null;
  onStart: () => void;
}

export function VocabularyReviewSummary({
  dueCount,
  nextDueLabel,
  onStart,
}: VocabularyReviewSummaryProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const hasDue = dueCount > 0;

  return (
    <section className="vocabulary-review-summary" aria-labelledby={titleId}>
      <div className="vocabulary-review-summary__copy">
        <h2 id={titleId} className="vocabulary-review-summary__title">
          {t('vocabulary.review.section')}
        </h2>
        {hasDue ? (
          <p className="vocabulary-review-summary__status">
            <strong className="vocabulary-review-summary__count">
              {dueCount}
            </strong>{' '}
            <span className="vocabulary-review-summary__unit">
              {t('vocabulary.review.summaryDue', { count: dueCount })}
            </span>
          </p>
        ) : (
          <div>
            <p className="vocabulary-review-summary__status vocabulary-review-summary__status--quiet">
              {t('vocabulary.review.summaryNone')}
            </p>
            {nextDueLabel && (
              <p className="vocabulary-review-summary__next">
                {t('vocabulary.review.summaryNext', {
                  date: nextDueLabel,
                })}
              </p>
            )}
          </div>
        )}
      </div>
      {hasDue && (
        <button
          type="button"
          className="data-button data-button--primary vocabulary-review-summary__start"
          onClick={onStart}
        >
          {t('vocabulary.review.start')}
        </button>
      )}
    </section>
  );
}

interface VocabularyReviewCommonProps {
  onExit: () => void;
}

export interface VocabularyReviewActiveProps extends VocabularyReviewCommonProps {
  entry: VocabularyReviewEntry;
  position: number;
  total: number;
  revealed: boolean;
  onReveal: () => void;
  onRate: (rating: 'known' | 'unknown') => void;
  knownDueLabel: string;
  unknownDueLabel: string;
  saveError: boolean;
}

export interface VocabularyReviewCompletionProps
  extends VocabularyReviewCommonProps {
  entry: null;
  knownCount: number;
  unknownCount: number;
}

export type VocabularyReviewSessionProps =
  | VocabularyReviewActiveProps
  | VocabularyReviewCompletionProps;

export function VocabularyReviewSession(props: VocabularyReviewSessionProps) {
  if (props.entry === null) {
    return (
      <VocabularyReviewComplete
        onExit={props.onExit}
        knownCount={props.knownCount}
        unknownCount={props.unknownCount}
      />
    );
  }

  return <VocabularyReviewActive {...props} />;
}

function VocabularyReviewActive({
  entry,
  position,
  total,
  revealed,
  onReveal,
  onRate,
  onExit,
  knownDueLabel,
  unknownDueLabel,
  saveError,
}: VocabularyReviewActiveProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const termId = useId();
  const knownHintId = useId();
  const unknownHintId = useId();
  const termRef = useRef<HTMLHeadingElement>(null);
  const meaningRef = useRef<HTMLParagraphElement>(null);

  // Keep keyboard users in the card: a new card focuses its term, and revealing
  // moves focus to the meaning so it is read before the grade choices.
  useEffect(() => {
    if (revealed) {
      meaningRef.current?.focus();
    } else {
      termRef.current?.focus();
    }
  }, [entry.id, revealed]);

  const translation = entry.translation.trim();
  const context = entry.context.trim();
  const progress =
    total > 0 ? Math.min(100, Math.max(0, (position / total) * 100)) : 0;

  return (
    <section className="vocabulary-review-session" aria-labelledby={headingId}>
      <div className="vocabulary-review__top">
        <div className="vocabulary-review__heading">
          <h2 id={headingId} className="vocabulary-review__title">
            {t('vocabulary.review.section')}
          </h2>
          <p className="vocabulary-review__position">
            {t('vocabulary.review.position', { position, total })}
          </p>
        </div>
        <button
          type="button"
          className="data-button data-button--quiet vocabulary-review__exit"
          onClick={onExit}
        >
          {t('vocabulary.review.exit')}
        </button>
      </div>

      <div className="vocabulary-review__progress" aria-hidden="true">
        <span
          className="vocabulary-review__progress-value"
          style={{ width: `${progress}%` }}
        />
      </div>

      <div
        key={`${entry.id}:${revealed ? 'back' : 'front'}`}
        className={`vocabulary-review-card${
          revealed
            ? ' vocabulary-review-card--back'
            : ' vocabulary-review-card--front'
        }`}
        role="group"
        aria-labelledby={termId}
      >
        <h3
          id={termId}
          ref={termRef}
          tabIndex={-1}
          className="vocabulary-review-card__term"
          lang="fr"
        >
          {entry.term}
        </h3>

        {revealed && (
          <div className="vocabulary-review-card__body">
            <div className="vocabulary-review-card__meaning">
              <p className="vocabulary-review-card__label">
                {t('vocabulary.translationLabel')}
              </p>
              <p
                ref={meaningRef}
                tabIndex={-1}
                className={`vocabulary-review-card__translation${
                  translation
                    ? ''
                    : ' vocabulary-review-card__translation--empty'
                }`}
                lang={translation ? 'zh-CN' : undefined}
              >
                {translation || t('vocabulary.translationEmpty')}
              </p>
              {!translation && (
                <p className="vocabulary-review-card__hint">
                  {t('vocabulary.review.missingHint')}
                </p>
              )}
            </div>

            {context && (
              <div className="vocabulary-review-card__context">
                <p className="vocabulary-review-card__label">
                  {t('vocabulary.review.contextLabel')}
                </p>
                <blockquote
                  className="vocabulary-review-card__context-text"
                  lang="fr"
                >
                  {context}
                </blockquote>
              </div>
            )}
          </div>
        )}
      </div>

      {revealed ? (
        <div className="vocabulary-review__grade-panel">
          <div className="vocabulary-review__grades">
            <button
              type="button"
              className="vocabulary-review__grade vocabulary-review__grade--known"
              onClick={() => onRate('known')}
              aria-label={t('vocabulary.review.known')}
              aria-describedby={knownHintId}
            >
              <span className="vocabulary-review__grade-label">
                {t('vocabulary.review.known')}
              </span>
              <span
                id={knownHintId}
                className="vocabulary-review__grade-due"
              >
                {t('vocabulary.review.nextDue', { due: knownDueLabel })}
              </span>
            </button>
            <button
              type="button"
              className="vocabulary-review__grade vocabulary-review__grade--unknown"
              onClick={() => onRate('unknown')}
              aria-label={t('vocabulary.review.unknown')}
              aria-describedby={unknownHintId}
            >
              <span className="vocabulary-review__grade-label">
                {t('vocabulary.review.unknown')}
              </span>
              <span
                id={unknownHintId}
                className="vocabulary-review__grade-due"
              >
                {t('vocabulary.review.nextDue', { due: unknownDueLabel })}
              </span>
            </button>
          </div>
          {saveError && (
            <p
              className="data-notice data-notice--error vocabulary-review__error"
              role="alert"
            >
              {t('vocabulary.review.saveError')}
            </p>
          )}
        </div>
      ) : (
        <div className="vocabulary-review__actions">
          <button
            type="button"
            className="data-button data-button--primary vocabulary-review__reveal"
            onClick={onReveal}
          >
            {t('vocabulary.review.reveal')}
          </button>
        </div>
      )}
    </section>
  );
}

function VocabularyReviewComplete({
  onExit,
  knownCount,
  unknownCount,
}: Omit<VocabularyReviewCompletionProps, 'entry'>) {
  const { t } = useTranslation();
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  return (
    <section
      className="vocabulary-review-complete"
      aria-labelledby={titleId}
    >
      <p className="vocabulary-review-complete__kicker">
        {t('vocabulary.review.section')}
      </p>
      <h2
        id={titleId}
        ref={titleRef}
        tabIndex={-1}
        className="vocabulary-review-complete__title"
      >
        {t('vocabulary.review.completeTitle')}
      </h2>
      <dl className="vocabulary-review-complete__counts">
        <div className="vocabulary-review-complete__count">
          <dt className="vocabulary-review-complete__count-label">
            {t('vocabulary.review.knownCount')}
          </dt>
          <dd className="vocabulary-review-complete__count-value">
            {knownCount}
          </dd>
        </div>
        <div className="vocabulary-review-complete__count">
          <dt className="vocabulary-review-complete__count-label">
            {t('vocabulary.review.unknownCount')}
          </dt>
          <dd className="vocabulary-review-complete__count-value">
            {unknownCount}
          </dd>
        </div>
      </dl>
      <button
        type="button"
        className="data-button data-button--primary vocabulary-review-complete__finish"
        onClick={onExit}
      >
        {t('vocabulary.review.finish')}
      </button>
    </section>
  );
}

export interface VocabularyReviewDueProps {
  kind: 'new' | 'due' | 'scheduled';
  dueLabel?: string;
}

export function VocabularyReviewDue({
  kind,
  dueLabel,
}: VocabularyReviewDueProps) {
  const { t } = useTranslation();
  const label =
    kind === 'new'
      ? t('vocabulary.review.due.new')
      : kind === 'due'
        ? t('vocabulary.review.due.due')
        : dueLabel
          ? t('vocabulary.review.due.scheduledWithDate', { date: dueLabel })
          : t('vocabulary.review.due.scheduled');

  return (
    <span className={`vocabulary-review-due vocabulary-review-due--${kind}`}>
      <span className="vocabulary-review-due__dot" aria-hidden="true" />
      <span className="vocabulary-review-due__label">{label}</span>
    </span>
  );
}
