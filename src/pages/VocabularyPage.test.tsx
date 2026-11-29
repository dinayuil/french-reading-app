import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import VocabularyPage from './VocabularyPage';
import {
  addVocabulary,
  listVocabulary,
  reviewVocabulary,
} from '../features/vocabulary/vocabulary';
import { i18n } from '../i18n';

function renderPage() {
  return render(
    <MemoryRouter>
      <VocabularyPage />
    </MemoryRouter>,
  );
}

function seedEntries() {
  addVocabulary({
    term: 'flâner',
    translation: '漫步，闲逛',
    context: 'Il aime flâner le long de la Seine.',
    articleId: '2026-11-09-tour-eiffel',
    articleTitle: 'La tour Eiffel',
  });
  addVocabulary({
    term: 'situé',
    context: 'La tour Eiffel est un grand monument situé à Paris.',
    articleId: '2026-11-10-paris',
    articleTitle: 'Un matin à Paris',
  });
}

describe('VocabularyPage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await act(async () => {
      await i18n.changeLanguage('fr');
    });
    localStorage.clear();
  });

  it('shows an empty notebook with a way back to reading', () => {
    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Mon carnet de mots' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Votre carnet est vide' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Lire un article' }),
    ).toHaveAttribute('href', '/');
    expect(
      screen.queryByRole('button', { name: 'Reprendre la lecture' }),
    ).not.toBeInTheDocument();
  });

  it('lists entries with translation, French context and the source article', () => {
    seedEntries();
    renderPage();

    const entry = screen.getByRole('article', { name: 'flâner' });
    expect(within(entry).getByText('漫步，闲逛')).toBeInTheDocument();
    expect(
      within(entry).getByText('Il aime flâner le long de la Seine.'),
    ).toHaveAttribute('lang', 'fr');
    expect(
      within(entry).getByRole('link', { name: /La tour Eiffel/ }),
    ).toHaveAttribute('href', '/read/2026-11-09-tour-eiffel');
    expect(within(entry).getByText(/Ajouté le/)).toBeInTheDocument();
    expect(screen.getByText('2 mots enregistrés')).toBeInTheDocument();
  });

  it('filters by term, translation and source title', async () => {
    seedEntries();
    renderPage();

    const search = screen.getByLabelText('Rechercher dans le carnet');
    await userEvent.type(search, 'paris');

    expect(
      screen.getByRole('article', { name: 'situé' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'flâner' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('1 résultat(s)')).toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, 'flâner');
    expect(
      screen.getByRole('article', { name: 'flâner' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('article', { name: 'situé' }),
    ).not.toBeInTheDocument();
  });

  it('edits and saves a translation', async () => {
    seedEntries();
    renderPage();

    const entry = screen.getByRole('article', { name: 'flâner' });
    await userEvent.click(
      within(entry).getByRole('button', {
        name: 'Modifier la traduction : flâner',
      }),
    );

    const field = within(entry).getByLabelText('Traduction de « flâner »');
    await userEvent.clear(field);
    await userEvent.type(field, '悠闲地散步');
    await userEvent.click(
      within(entry).getByRole('button', { name: 'Enregistrer' }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Traduction enregistrée.',
    );
    expect(
      listVocabulary().find((item) => item.term === 'flâner')?.translation,
    ).toBe('悠闲地散步');
    expect(within(entry).getByText('悠闲地散步')).toBeInTheDocument();
  });

  it('deletes only after an inline confirmation and keeps the deletion stored', async () => {
    seedEntries();
    renderPage();

    const entry = screen.getByRole('article', { name: 'flâner' });
    await userEvent.click(
      within(entry).getByRole('button', { name: 'Supprimer' }),
    );

    expect(
      within(entry).getByText('Supprimer « flâner » ?'),
    ).toBeInTheDocument();
    expect(listVocabulary()).toHaveLength(2);

    await userEvent.click(
      within(entry).getByRole('button', { name: 'Supprimer définitivement' }),
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Mot supprimé.',
    );
    expect(listVocabulary()).toHaveLength(1);
    expect(
      screen.queryByRole('article', { name: 'flâner' }),
    ).not.toBeInTheDocument();
  });

  it('switches the notebook interface to Chinese', async () => {
    seedEntries();
    await act(async () => {
      await i18n.changeLanguage('zh');
    });
    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: '我的单词本' }),
    ).toBeInTheDocument();
    expect(screen.getByText('共 2 个词条')).toBeInTheDocument();
    expect(
      screen.getByLabelText('搜索单词本'),
    ).toBeInTheDocument();
    const entry = screen.getByRole('article', { name: 'flâner' });
    expect(
      within(entry).getByRole('button', { name: /修改释义.*flâner/ }),
    ).toBeInTheDocument();
  });

  it('reveals cards, persists each rating, and makes the unknown card available again when due', async () => {
    const now = Date.parse('2026-11-29T10:00:00.000Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await act(async () => {
      await i18n.changeLanguage('zh');
    });
    addVocabulary({
      term: 'flâner',
      translation: '漫步，闲逛',
      context: 'Il aime flâner le long de la Seine.',
      articleId: 'article-a',
      articleTitle: 'Article A',
    });
    const page = renderPage();
    await userEvent.click(screen.getByRole('button', { name: '开始复习' }));
    expect(screen.getByText('flâner')).toBeVisible();
    expect(screen.queryByText('漫步，闲逛')).toBeNull();
    expect(screen.queryByRole('button', { name: /^认识/ })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '查看释义' }));
    expect(screen.getByText('漫步，闲逛')).toBeVisible();
    expect(screen.getByText('Il aime flâner le long de la Seine.')).toBeVisible();
    const unknown = screen.getByRole('button', { name: /^不认识/ });
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota exceeded');
    });
    await userEvent.click(unknown);
    expect(screen.getByRole('alert')).toBeVisible();
    expect(listVocabulary()[0]?.review).toBeUndefined();
    storageWrite.mockRestore();

    await userEvent.click(unknown);
    expect(listVocabulary()[0]?.review?.dueAt).toBe('2026-11-29T10:10:00.000Z');

    page.unmount();
    const reloaded = renderPage();
    const startBeforeDue = screen.queryByRole('button', { name: '开始复习' });
    expect(startBeforeDue?.matches(':enabled') ?? false).toBe(false);
    clock.mockReturnValue(now + 600_000);
    act(() => window.dispatchEvent(new Event('focus')));

    await userEvent.click(screen.getByRole('button', { name: '开始复习' }));
    await userEvent.click(screen.getByRole('button', { name: '查看释义' }));
    await userEvent.click(screen.getByRole('button', { name: /^认识/ }));
    expect(listVocabulary()[0]?.review).toMatchObject({
      knownStreak: 1,
      dueAt: '2026-11-30T10:10:00.000Z',
    });
    reloaded.unmount();
  });

  it('makes a newly due card available while the notebook stays open', async () => {
    await act(async () => {
      await i18n.changeLanguage('zh');
    });
    vi.useFakeTimers();
    const now = Date.parse('2026-11-29T10:00:00.000Z');
    vi.setSystemTime(now);
    const entry = addVocabulary({ term: 'relire', articleId: 'a', articleTitle: 'Article A' });
    reviewVocabulary(entry.id, 'unknown', now - 599_000);
    renderPage();

    expect(screen.queryByRole('button', { name: '开始复习' })?.matches(':enabled') ?? false)
      .toBe(false);
    expect(screen.getByText(/^下次复习/)).toBeVisible();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByRole('button', { name: '开始复习' })).toBeEnabled();
  });
});
