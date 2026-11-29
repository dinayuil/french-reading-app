import { Link, useMatch, type LinkProps } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export default function ViewVocabularyLink({
  className,
  onClick,
}: Pick<LinkProps, 'className' | 'onClick'>) {
  const { t } = useTranslation();
  const readingRoute = useMatch('/read/:id');

  return (
    <Link
      to="/mots"
      state={readingRoute ? { fromReading: true } : undefined}
      className={className}
      onClick={onClick}
    >
      {t('read.viewVocabulary')}
    </Link>
  );
}
