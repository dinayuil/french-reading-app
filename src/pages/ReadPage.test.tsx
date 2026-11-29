import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  waitFor,
  act,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
import ReadPage from './ReadPage';
import VocabularyPage from './VocabularyPage';
import {
  resolveArticleById,
  resolveArticleFamilyById,
} from '../lib/content';
import { lookupFrToZh } from '../lib/dictionary';
import { i18n } from '../i18n';
import { readStudyData } from '../features/data/backup';
import {
  getReadingProgress,
  saveReadingProgress,
} from '../features/data/studyData';
import { addVocabulary, listVocabulary } from '../features/vocabulary/vocabulary';
import {
  listArticleMarks,
  setArticleMark,
} from '../features/marks/articleMarks';
import type { Article, ArticleImage, ArticleIndexEntry } from '../types/content';

vi.mock('../lib/content', () => ({
  resolveArticleById: vi.fn(),
  resolveArticleFamilyById: vi.fn(),
  resolveImageUrl: vi.fn((path: string) => `/data/${path}`),
}));

vi.mock('../lib/dictionary', () => ({
  lookupFrToZh: vi.fn(),
}));

const article: Article = {
  id: '2026-11-09-tour-eiffel',
  title: 'La tour Eiffel',
  level: 'B1',
  theme: 'culture',
  date: '2026-11-09',
  summary: 'Un article de test sur la tour Eiffel.',
  paragraphs: [
    {
      sentences: ['La tour Eiffel est situé à Paris.'],
    },
  ],
  glossary: [{ term: 'situé' }, { term: 'Paris' }],
  questions: [],
  translations: {
    zh: {
      title: '埃菲尔铁塔',
      summary: '一篇关于埃菲尔铁塔的测试文章。',
      paragraphs: [
        {
          sentences: ['埃菲尔铁塔位于巴黎。'],
        },
      ],
      glossary: { situé: '位于，坐落在', Paris: '巴黎市' },
      questions: {},
    },
  },
  source: {
    site: 'Wikipédia en français',
    title: 'Tour Eiffel',
    authors: ['Contributeurs de Wikipédia'],
    url: 'https://fr.wikipedia.org/wiki/Tour_Eiffel',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    retrievedAt: '2026-11-09',
    revisionId: '241075004',
  },
  adaptation: {
    model: 'rédaction interne',
    date: '2026-11-09',
    changes: 'Version simplifiée au niveau B1.',
    reviewer: 'révision éditoriale',
  },
  license: {
    name: 'CC BY-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
  },
};

const articleImage: ArticleImage = {
  path: 'images/2026-11-09-tour-eiffel-0123456789ab.jpg',
  alt: 'La tour Eiffel vue depuis le Champ-de-Mars',
  author: 'Jane Doe',
  sourceUrl:
    'https://commons.wikimedia.org/wiki/File:Tour_Eiffel_Champ_de_Mars.jpg?oldid=123456789',
  license: 'CC BY-SA 3.0',
  licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
  changes: 'Image redimensionnée à 1200 px de large.',
  width: 1200,
  height: 800,
  byteLength: 345_678,
  sha256: '0123456789abcdef'.repeat(4),
  fileRevisionId: '123456789',
  retrievedAt: '2026-11-14',
};

const highlightArticle: Article = {
  ...article,
  paragraphs: [
    {
      sentences: [
        'Paris attire les visiteurs. La tour Eiffel est situé à Paris.',
      ],
    },
  ],
  translations: {
    zh: {
      ...article.translations.zh,
      paragraphs: [
        {
          sentences: [
            '巴黎吸引游客。埃菲尔铁塔位于巴黎。',
          ],
        },
      ],
    },
  },
};

const overlappingArticle: Article = {
  ...article,
  paragraphs: [
    {
      sentences: ['Très très très bien.'],
    },
  ],
  translations: {
    zh: {
      ...article.translations.zh,
      paragraphs: [{ sentences: ['非常好。'] }],
    },
  },
};

function renderRead(path = '/read/2026-11-09-tour-eiffel') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/read/:id" element={<ReadPage />} />
        <Route path="/read" element={<ReadPage />} />
        <Route path="/mots" element={<VocabularyPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function articleIndexEntry(value: Article): ArticleIndexEntry {
  return {
    id: value.id,
    title: value.title,
    level: value.level,
    theme: value.theme,
    date: value.date,
    summary: value.summary,
    path: `articles/${value.id}.json`,
  };
}

function NavigateButton({ to, children }: { to: string; children: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      {children}
    </button>
  );
}

function renderReadWithRouteControls(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/read/:id" element={<ReadPage />} />
      </Routes>
      <NavigateButton to="/read/2026-11-09-tour-eiffel-b2">Open B2 route</NavigateButton>
    </MemoryRouter>,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * Mounts the reader and flushes the article promise plus React passive
 * effects inside act. Reading time starts in a passive effect, so a test
 * that advances the mocked clock must wait for that effect instead of
 * racing the scheduler once the article heading is in the DOM.
 */
async function renderSettledRead() {
  let result!: ReturnType<typeof renderRead>;
  await act(async () => {
    result = renderRead();
  });
  return result;
}

function mockSelection(
  text: string,
  getNode: () => Element | null = () =>
    document.querySelector('.sentence-fr'),
) {
  let selectedText = text;
  const selection = {
    toString: () => selectedText,
    get isCollapsed() {
      return selectedText.length === 0;
    },
    get anchorNode() {
      return selectedText ? getNode() : null;
    },
    get focusNode() {
      return selectedText ? getNode() : null;
    },
    get rangeCount() {
      return selectedText ? 1 : 0;
    },
    getRangeAt: () => ({
      startContainer: getNode(),
      endContainer: getNode(),
    }),
    removeAllRanges: () => {
      selectedText = '';
    },
  };

  vi.stubGlobal('getSelection', vi.fn(() => selection));
  return selection;
}

describe('ReadPage', () => {
  let now = 0;
  const mountDate = new Date('2026-11-10T00:00:00Z');

  beforeEach(() => {
    now = 0;
    mountDate.setTime(Date.parse('2026-11-10T00:00:00Z'));
    vi.mocked(resolveArticleById).mockReset();
    vi.mocked(resolveArticleById).mockResolvedValue(article);
    vi.mocked(resolveArticleFamilyById).mockReset();
    vi.mocked(resolveArticleFamilyById).mockImplementation(async (id) => ({
      article: await resolveArticleById(id),
      versions: [articleIndexEntry(article)],
    }));
    vi.mocked(lookupFrToZh).mockReset();
    window.getSelection()?.removeAllRanges();

    vi.spyOn(performance, 'now').mockImplementation(() => now);

    class MockedDate extends Date {
      constructor(...args: unknown[]) {
        const dateArgs = args.length === 0 ? [mountDate] : args;
        super(...(dateArgs as [string | number | Date]));
      }
      static override now(): number {
        return mountDate.getTime();
      }
    }
    vi.stubGlobal('Date', MockedDate);

    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, 'scrollY');
    Reflect.deleteProperty(window, 'innerHeight');
    Reflect.deleteProperty(document.documentElement, 'scrollHeight');
  });

  function advanceTime(ms: number) {
    act(() => {
      now += ms;
    });
  }

  it('renders the French title, summary and sentences', async () => {
    renderRead();

    const title = await screen.findByRole('heading', { name: article.title });
    expect(title).toHaveAttribute('lang', 'fr');
    expect(screen.getByText(article.summary)).toHaveAttribute('lang', 'fr');
    expect(
      screen.queryByText(article.translations.zh.title),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(article.translations.zh.summary),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('level-badge')).toHaveTextContent('B1');
    expect(
      screen.getByText((content) => content.includes('La tour Eiffel est')),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'situé : 位于，坐落在' }),
    ).toBeInTheDocument();
  });

  it('opens a legacy deep link for its own level and hides a single-version switcher', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });

    expect(resolveArticleFamilyById).toHaveBeenCalledWith(article.id);
    expect(
      screen.queryByRole('navigation', { name: 'Versions de cet article' }),
    ).not.toBeInTheDocument();
  });

  it('opens an alternate-level deep link and marks that level as current', async () => {
    const a2: Article = {
      ...article,
      id: '2026-11-09-tour-eiffel-a2',
      title: 'La tour Eiffel en mots simples',
      level: 'A2',
    };
    const b2: Article = {
      ...article,
      id: '2026-11-09-tour-eiffel-b2',
      title: 'La tour Eiffel en détail',
      level: 'B2',
    };
    const versions = [a2, article, b2].map(articleIndexEntry);
    const byId = new Map([[a2.id, a2], [article.id, article], [b2.id, b2]]);
    vi.mocked(resolveArticleFamilyById).mockImplementation(async (id) => ({
      article: byId.get(id) ?? article,
      versions,
    }));

    renderRead(`/read/${a2.id}`);

    expect(
      await screen.findByRole('heading', { name: a2.title }),
    ).toBeInTheDocument();
    const navigation = screen.getByRole('navigation', {
      name: 'Versions de cet article',
    });
    expect(resolveArticleFamilyById).toHaveBeenCalledWith(a2.id);
    expect(within(navigation).getByRole('link', { name: 'A2' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await act(async () => {
      await i18n.changeLanguage('zh');
    });
    const chineseNavigation = screen.getByRole('navigation', {
      name: '本文等级版本',
    });
    expect(within(chineseNavigation).getByText('版本')).toBeInTheDocument();
    expect(
      within(chineseNavigation).getByRole('link', { name: 'A2' }),
    ).toHaveAttribute('aria-current', 'page');
    await act(async () => {
      await i18n.changeLanguage('fr');
    });
  });

  it('switches between sibling levels and keeps the selected article practice path', async () => {
    const a2: Article = {
      ...article,
      id: '2026-11-09-tour-eiffel-a2',
      title: 'La tour Eiffel en mots simples',
      level: 'A2',
      summary: 'Un texte plus simple.',
      translations: {
        ...article.translations,
        zh: { ...article.translations.zh, title: '简单介绍埃菲尔铁塔' },
      },
    };
    const b2: Article = {
      ...article,
      id: '2026-11-09-tour-eiffel-b2',
      title: 'La tour Eiffel en détail',
      level: 'B2',
      summary: 'Un texte plus détaillé.',
      translations: {
        ...article.translations,
        zh: { ...article.translations.zh, title: '详细介绍埃菲尔铁塔' },
      },
    };
    const versions = [a2, article, b2].map(articleIndexEntry);
    const byId = new Map([[a2.id, a2], [article.id, article], [b2.id, b2]]);
    vi.mocked(resolveArticleFamilyById).mockImplementation(async (id) => ({
      article: byId.get(id) ?? article,
      versions,
    }));

    renderRead();

    await screen.findByRole('heading', { name: article.title });
    const navigation = screen.getByRole('navigation', {
      name: 'Versions de cet article',
    });
    expect(within(navigation).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'A2',
      'B1',
      'B2',
    ]);
    expect(within(navigation).getByRole('link', { name: 'B1' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await userEvent.click(within(navigation).getByRole('link', { name: 'A2' }));
    expect(
      await screen.findByRole('heading', { name: a2.title }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Traduction chinoise' }),
    );
    expect(screen.getByText('简单介绍埃菲尔铁塔')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Commencer l'exercice" })).toHaveAttribute(
      'href',
      `/practice/${a2.id}`,
    );

    await userEvent.click(
      within(screen.getByRole('navigation', { name: 'Versions de cet article' }))
        .getByRole('link', { name: 'B2' }),
    );
    expect(
      await screen.findByRole('heading', { name: b2.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Traduction chinoise' }),
    ).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(
      screen.getByRole('button', { name: 'Traduction chinoise' }),
    );
    expect(screen.getByText('详细介绍埃菲尔铁塔')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: "Commencer l'exercice" })).toHaveAttribute(
      'href',
      `/practice/${b2.id}`,
    );
    expect(resolveArticleFamilyById).toHaveBeenLastCalledWith(b2.id);
  });

  it('ignores stale article loads after the route changes again', async () => {
    const a2 = {
      ...article,
      id: '2026-11-09-tour-eiffel-a2',
      title: 'La tour Eiffel en mots simples',
      level: 'A2' as const,
    };
    const b2 = {
      ...article,
      id: '2026-11-09-tour-eiffel-b2',
      title: 'La tour Eiffel en détail',
      level: 'B2' as const,
    };
    const versions = [a2, article, b2].map(articleIndexEntry);
    const a2Request = deferred<{ article: Article; versions: ArticleIndexEntry[] }>();
    const b2Request = deferred<{ article: Article; versions: ArticleIndexEntry[] }>();
    vi.mocked(resolveArticleFamilyById).mockImplementation((id) => {
      if (id === a2.id) return a2Request.promise;
      if (id === b2.id) return b2Request.promise;
      return Promise.resolve({ article, versions });
    });

    renderReadWithRouteControls(`/read/${article.id}`);
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(
      within(screen.getByRole('navigation', { name: 'Versions de cet article' }))
        .getByRole('link', { name: 'A2' }),
    );
    await waitFor(() =>
      expect(resolveArticleFamilyById).toHaveBeenLastCalledWith(a2.id),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open B2 route' }));
    await waitFor(() =>
      expect(resolveArticleFamilyById).toHaveBeenLastCalledWith(b2.id),
    );

    await act(async () => {
      b2Request.resolve({ article: b2, versions });
    });
    expect(
      await screen.findByRole('heading', { name: b2.title }),
    ).toBeInTheDocument();

    await act(async () => {
      a2Request.resolve({ article: a2, versions });
    });

    expect(screen.getByRole('heading', { name: b2.title })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: a2.title })).not.toBeInTheDocument();
  });

  it('renders the attributed article image before the body', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue({
      ...article,
      image: articleImage,
    });

    renderRead();
    await screen.findByRole('heading', { name: article.title });

    const figure = screen.getByTestId('article-image');
    expect(figure.nextElementSibling).toBe(screen.getByTestId('article-body'));
    expect(screen.getByRole('img', { name: articleImage.alt })).toHaveAttribute(
      'src',
      `/data/${articleImage.path}`,
    );
    expect(
      screen.getByRole('link', { name: 'Wikimedia Commons' }),
    ).toHaveAttribute('href', articleImage.sourceUrl);
    expect(
      screen.getByRole('link', { name: articleImage.license }),
    ).toHaveAttribute('href', articleImage.licenseUrl);
  });

  it('renders no image figure for articles without an image', async () => {
    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });

    expect(container.querySelector('figure')).toBeNull();
  });

  it('shows the Global Voices attribution before the article when requested', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue({
      ...article,
      source: {
        ...article.source,
        site: 'Global Voices en Français',
        authors: ['Mamisoa Raveloaritiana'],
        url: 'https://fr.globalvoices.org/2026/11/09/304239/',
        license: 'CC BY 3.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
        retrievedAt: '2026-11-10',
        publishedAt: '2026-11-09',
        attributionPosition: 'top',
      },
    });

    const { container } = renderRead();

    await screen.findByRole('heading', { name: article.title });
    const top = container.querySelector('.global-voices-attribution');
    expect(top).not.toBeNull();
    expect(top).toHaveTextContent('Mamisoa Raveloaritiana');
    expect(top).toHaveTextContent('2026-11-09');
    expect(
      top!.compareDocumentPosition(screen.getByTestId('article-body')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the French loading text until the article resolves', async () => {
    let resolveArticle: (value: Article) => void = () => {};
    vi.mocked(resolveArticleById).mockImplementation(
      () =>
        new Promise<Article>((resolve) => {
          resolveArticle = resolve;
        }),
    );

    renderRead();

    expect(screen.getByRole('status')).toHaveTextContent('Chargement…');
    expect(
      screen.queryByRole('link', { name: "Commencer l'exercice" }),
    ).not.toBeInTheDocument();

    await act(async () => {
      resolveArticle(article);
    });

    expect(
      await screen.findByRole('heading', { name: article.title }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Chargement…')).not.toBeInTheDocument();
  });

  it('hides Chinese title, summary and sentences until the toggle is clicked', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });

    expect(
      screen.queryByText(article.translations.zh.title),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(article.translations.zh.summary),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(article.translations.zh.paragraphs[0].sentences[0]),
    ).not.toBeInTheDocument();

    const toggle = screen.getByRole('button', { name: 'Traduction chinoise' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(article.translations.zh.title)).toBeInTheDocument();
    expect(
      screen.getByText(article.translations.zh.summary),
    ).toBeInTheDocument();
    expect(
      screen.getByText(article.translations.zh.paragraphs[0].sentences[0]),
    ).toBeInTheDocument();

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.queryByText(article.translations.zh.title),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(article.translations.zh.summary),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(article.translations.zh.paragraphs[0].sentences[0]),
    ).not.toBeInTheDocument();
  });

  it('switches UI labels to Chinese while keeping the French article and toggle state', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(
      screen.getByRole('button', { name: 'Traduction chinoise' }),
    );

    expect(screen.getByText(article.translations.zh.title)).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage('zh');
    });

    expect(
      screen.getByRole('link', { name: '开始练习' }),
    ).toHaveAttribute('href', '/practice/2026-11-09-tour-eiffel');
    expect(
      screen.getByRole('button', { name: '中文对照' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('heading', { name: article.title }),
    ).toHaveAttribute('lang', 'fr');
    expect(screen.getByText(article.translations.zh.title)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'situé：位于，坐落在' }),
    ).toBeInTheDocument();
  });

  it('shows a glossary term explanation when clicked', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByRole('button', { name: /situé/ }));

    const panel = screen.getByRole('dialog', {
      name: 'Vocabulaire et traduction',
    });
    expect(panel).toHaveTextContent('situé');
    expect(panel).toHaveTextContent('位于，坐落在');
    expect(
      screen.getByRole('button', { name: 'Traduire' }),
    ).toBeInTheDocument();
  });

  it('localizes the explanation panel with the UI language', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByRole('button', { name: /situé/ }));

    expect(
      screen.getByRole('dialog', { name: 'Vocabulaire et traduction' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fermer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Traduire' })).toBeInTheDocument();

    await act(async () => {
      await i18n.changeLanguage('zh');
    });

    const panel = screen.getByRole('dialog', { name: '词汇与翻译' });
    expect(panel).toHaveTextContent('位于，坐落在');
    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查翻译' })).toBeInTheDocument();
  });

  it('focuses the close button and closes on Escape', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByRole('button', { name: /situé/ }));

    expect(screen.getByRole('button', { name: 'Fermer' })).toHaveFocus();

    await userEvent.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('renders the license block', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });

    expect(screen.getByText(/Texte adapté de/)).toBeInTheDocument();
    expect(screen.getByText(/Aucune approbation par l'auteur original\./)).toBeInTheDocument();
  });

  it('links to the practice page', async () => {
    renderRead();

    await screen.findByRole('heading', { name: article.title });

    const practiceLink = screen.getByRole('link', {
      name: "Commencer l'exercice",
    });
    expect(practiceLink).toHaveAttribute('href', '/practice/2026-11-09-tour-eiffel');
  });

  it('shows translation button and looks up selected text', async () => {
    vi.mocked(lookupFrToZh).mockResolvedValue('巴黎');
    mockSelection('Paris');

    renderRead();

    await screen.findByRole('heading', { name: article.title });

    const articleBody = screen.getByTestId('article-body');
    await userEvent.click(articleBody);

    const translateButton = await screen.findByRole('button', {
      name: 'Traduire la sélection',
    });
    await userEvent.click(translateButton);

    await waitFor(() => {
      expect(lookupFrToZh).toHaveBeenCalledWith('Paris');
    });

    expect(screen.getByText('巴黎')).toBeInTheDocument();
    expect(screen.getByText('Texte sélectionné')).toBeInTheDocument();
  });

  it('ignores a stale translation result after switching terms', async () => {
    let resolveFirst: (value: string) => void = () => {};
    const first = new Promise<string>((resolve) => {
      resolveFirst = resolve;
    });
    vi.mocked(lookupFrToZh).mockImplementationOnce(() => first);

    renderRead();

    await screen.findByRole('heading', { name: article.title });

    await userEvent.click(screen.getByRole('button', { name: /situé/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Traduire' }));
    expect(screen.getByText('Recherche en cours…')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Paris/ }));
    expect(screen.getByRole('dialog')).toHaveTextContent('巴黎市');

    await act(async () => {
      resolveFirst('旧翻译');
      await first;
    });

    expect(screen.queryByText('旧翻译')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('巴黎市');
  });

  it('adds a selected word to the notebook only after the explicit action', async () => {
    mockSelection('Paris');
    renderRead();
    await screen.findByRole('heading', { name: article.title });

    await userEvent.click(screen.getByTestId('article-body'));
    expect(listVocabulary()).toHaveLength(0);

    const add = await screen.findByRole('button', {
      name: 'Ajouter au carnet',
    });
    await userEvent.click(add);

    const [entry] = listVocabulary();
    expect(entry).toMatchObject({
      term: 'Paris',
      context: 'La tour Eiffel est situé à Paris.',
      articleId: article.id,
      articleTitle: article.title,
    });
    expect(screen.getByRole('status')).toHaveTextContent('Ajouté au carnet.');
    expect(
      screen.getByRole('link', { name: 'Voir le carnet' }),
    ).toHaveAttribute('href', '/mots');
  });

  it('returns to the open article and restores reading progress from the notebook', async () => {
    mockSelection('Paris');
    Object.defineProperty(window, 'scrollY', { value: 500, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 1_000, configurable: true });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 2_000,
      configurable: true,
    });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    renderRead();
    await screen.findByRole('heading', { name: article.title });
    window.dispatchEvent(new Event('scroll'));
    await userEvent.click(screen.getByTestId('article-body'));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Ajouter au carnet' }),
    );
    await userEvent.click(screen.getByRole('link', { name: 'Voir le carnet' }));

    expect(screen.getByRole('heading', { name: 'Mon carnet de mots' })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Paris' })).toBeInTheDocument();
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    await userEvent.click(screen.getByRole('button', { name: 'Reprendre la lecture' }));

    expect(await screen.findByRole('heading', { name: article.title })).toBeInTheDocument();
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 500));
  });

  it.each([
    { source: 'glossary panel', opener: /situé/, addLabel: 'Ajouter ce mot au carnet' },
    { source: 'marked words', opener: null, addLabel: 'Tout ajouter au carnet' },
  ])('returns from the notebook opened through the $source', async ({ opener, addLabel }) => {
    if (!opener) setArticleMark(article.id, 'situé', true);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    renderRead();
    await screen.findByRole('heading', { name: article.title });

    if (opener) await userEvent.click(screen.getByRole('button', { name: opener }));
    await userEvent.click(screen.getByRole('button', { name: addLabel }));
    await userEvent.click(screen.getByRole('link', { name: 'Voir le carnet' }));

    expect(screen.getByRole('article', { name: 'situé' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reprendre la lecture' }));
    expect(await screen.findByRole('heading', { name: article.title })).toBeInTheDocument();
  });

  it('stores the original source sentence when adding a glossary term', async () => {
    renderRead();
    await screen.findByRole('heading', { name: article.title });

    await userEvent.click(
      screen.getByRole('button', { name: /situé/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Ajouter ce mot au carnet' }),
    );

    expect(listVocabulary()[0]).toMatchObject({
      term: 'situé',
      translation: '位于，坐落在',
      context: 'La tour Eiffel est situé à Paris.',
      articleId: article.id,
      articleTitle: article.title,
    });
  });

  it('saves the translation returned by the lookup panel when asked', async () => {
    vi.mocked(lookupFrToZh).mockResolvedValue('巴黎');
    mockSelection('Paris');
    renderRead();
    await screen.findByRole('heading', { name: article.title });

    await userEvent.click(screen.getByTestId('article-body'));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Traduire la sélection' }),
    );
    expect(await screen.findByText('巴黎')).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Ajouter au carnet avec cette traduction',
      }),
    );

    expect(listVocabulary()[0]).toMatchObject({
      term: 'Paris',
      translation: '巴黎',
      articleTitle: article.title,
    });
  });

  it('shows a calm error and removes loading text when translation fails', async () => {
    vi.mocked(lookupFrToZh).mockResolvedValue(null);
    mockSelection('Paris');

    renderRead();

    await screen.findByRole('heading', { name: article.title });

    const articleBody = screen.getByTestId('article-body');
    await userEvent.click(articleBody);

    const translateButton = await screen.findByRole('button', {
      name: 'Traduire la sélection',
    });
    await userEvent.click(translateButton);

    await waitFor(() => {
      expect(
        screen.getByText('La traduction a échoué. Réessayez plus tard.'),
      ).toBeInTheDocument();
    });

    expect(screen.queryByText('Recherche en cours…')).not.toBeInTheDocument();
  });

  it('shows a localized error state with the raw detail collapsed', async () => {
    vi.mocked(resolveArticleById).mockRejectedValue(new Error('network down'));

    renderRead();

    expect(
      await screen.findByRole('heading', {
        name: "Impossible de charger l'article.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Vérifiez votre connexion, puis réessayez.'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Réessayer' }),
    ).toBeInTheDocument();

    const details = screen.getByText('Détail technique').closest('details');
    expect(details).not.toHaveAttribute('open');
    expect(details).toHaveTextContent('network down');
  });

  it('shows a localized missing article id error', async () => {
    renderRead('/read');

    expect(
      await screen.findByRole('heading', {
        name: "Impossible de charger l'article.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Identifiant d'article manquant"),
    ).toBeInTheDocument();
    expect(resolveArticleFamilyById).not.toHaveBeenCalled();
  });

  it('saves a reading session on unmount when elapsed >= 1000 using the real hook', async () => {
    const mountTime = mountDate.toISOString();

    const { unmount } = await renderSettledRead();
    expect(
      screen.getByRole('heading', { name: article.title }),
    ).toBeInTheDocument();

    advanceTime(2_000);
    mountDate.setSeconds(mountDate.getSeconds() + 2);

    unmount();

    const sessions = readStudyData().readingSessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      articleId: article.id,
      startedAt: mountTime,
      durationMs: expect.any(Number),
    });
    expect(sessions[0].durationMs).toBeGreaterThanOrEqual(1900);
    expect(sessions[0].durationMs).toBeLessThanOrEqual(2100);
    expect(sessions[0].id).toEqual(expect.any(String));
    expect(new Date(sessions[0].startedAt).getTime()).toBeLessThan(Date.now());
  });

  it('checkpoints reading time on pagehide without duplicating the session', async () => {
    const { unmount } = await renderSettledRead();
    expect(
      screen.getByRole('heading', { name: article.title }),
    ).toBeInTheDocument();

    advanceTime(2_000);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    const checkpoint = readStudyData().readingSessions;
    expect(checkpoint).toHaveLength(1);
    const sessionId = checkpoint[0].id;
    expect(checkpoint[0].durationMs).toBeGreaterThanOrEqual(1_900);

    advanceTime(2_000);
    unmount();

    const final = readStudyData().readingSessions;
    expect(final).toHaveLength(1);
    expect(final[0].id).toBe(sessionId);
    expect(final[0].durationMs).toBeGreaterThanOrEqual(3_900);
  });

  it('checkpoints reading time when the tab is hidden', async () => {
    await renderSettledRead();
    expect(
      screen.getByRole('heading', { name: article.title }),
    ).toBeInTheDocument();

    advanceTime(1_500);
    act(() => {
      Object.defineProperty(document, 'visibilityState', {
        value: 'hidden',
        writable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const sessions = readStudyData().readingSessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0].durationMs).toBeGreaterThanOrEqual(1_400);
  });

  it('restores a saved reading position and records completion at the end', async () => {
    saveReadingProgress({
      articleId: article.id,
      position: 0.5,
      completed: false,
      updatedAt: '2026-11-09T10:00:00.000Z',
    });
    Object.defineProperty(window, 'scrollY', {
      value: 0,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: 1_000,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      value: 2_000,
      writable: true,
      configurable: true,
    });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    renderRead();
    await screen.findByRole('heading', { name: article.title });

    await waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith(0, 500);
    });

    act(() => {
      Object.defineProperty(window, 'scrollY', {
        value: 1_000,
        writable: true,
        configurable: true,
      });
      window.dispatchEvent(new Event('scroll'));
    });

    await waitFor(() => {
      expect(getReadingProgress(article.id)).toMatchObject({
        position: 1,
        completed: true,
      });
    });

    Reflect.deleteProperty(window, 'scrollY');
    Reflect.deleteProperty(window, 'innerHeight');
    Reflect.deleteProperty(document.documentElement, 'scrollHeight');
  });

  it('does not save a reading session when elapsed < 1000', async () => {
    const { unmount } = await renderSettledRead();
    expect(
      screen.getByRole('heading', { name: article.title }),
    ).toBeInTheDocument();

    advanceTime(500);
    unmount();

    expect(readStudyData().readingSessions).toHaveLength(0);
  });

  it('does not save a session while the article is still loading', async () => {
    vi.mocked(resolveArticleById).mockImplementation(
      () => new Promise(() => {}), // never resolves
    );

    const { unmount } = renderRead();
    advanceTime(2_000);
    unmount();

    expect(readStudyData().readingSessions).toHaveLength(0);
  });

  it('marks a selection, highlights every occurrence and keeps it out of the notebook', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    mockSelection('Paris');

    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByTestId('article-body'));

    const mark = await screen.findByTestId('mark-word');
    expect(mark).toHaveTextContent('Marquer');
    await userEvent.click(mark);

    const highlights = container.querySelectorAll('.mark-highlight');
    expect(highlights).toHaveLength(2);
    highlights.forEach((highlight) => {
      expect(highlight).toHaveTextContent('Paris');
    });
    expect(screen.getByTestId('article-body')).toHaveTextContent(
      'Paris attire les visiteurs. La tour Eiffel est situé à Paris.',
    );

    const markedRegion = screen.getByRole('region', {
      name: 'Mots marqués',
    });
    expect(within(markedRegion).getByText('Paris')).toBeInTheDocument();
    expect(
      within(markedRegion).getByRole('button', {
        name: 'Retirer la marque de « Paris »',
      }),
    ).toBeInTheDocument();
    expect(listArticleMarks(article.id)).toEqual(['Paris']);
    expect(listVocabulary()).toHaveLength(0);
  });

  it('adds only this article’s remaining marked terms and preserves saved entries', async () => {
    const sentence = 'L’exposition accueille le public jusqu’à dimanche.';
    vi.mocked(resolveArticleById).mockResolvedValue({
      ...article,
      paragraphs: [{ sentences: [sentence] }],
    });
    const existing = addVocabulary({
      term: 'jusqu’à dimanche',
      translation: '到星期日为止',
      articleId: article.id,
      articleTitle: article.title,
    });
    setArticleMark(article.id, "jusqu'à dimanche", true);
    setArticleMark(article.id, "l'exposition", true);
    setArticleMark(article.id, 'le public', true);
    setArticleMark(`${article.id}-a2`, 'dimanche', true);

    const { unmount } = renderRead();
    const marks = within(await screen.findByRole('region', { name: 'Mots marqués' }));
    await userEvent.click(
      marks.getByRole('button', { name: 'Retirer la marque de « le public »' }),
    );
    const addAll = marks.getByRole('button', { name: 'Tout ajouter au carnet' });
    await userEvent.click(addAll);

    expect(listVocabulary()).toHaveLength(2);
    expect(listVocabulary()).toEqual(
      expect.arrayContaining([
        existing,
        expect.objectContaining({
          term: "l'exposition",
          context: sentence,
          articleId: article.id,
          articleTitle: article.title,
        }),
      ]),
    );
    expect(listArticleMarks(article.id).sort()).toEqual([
      "jusqu'à dimanche",
      "l'exposition",
    ]);
    expect(lookupFrToZh).not.toHaveBeenCalled();
    expect(addAll).toBeDisabled();
    expect(marks.getByRole('link', { name: 'Voir le carnet' })).toHaveAttribute(
      'href',
      '/mots',
    );

    await userEvent.click(
      marks.getByRole('button', { name: "Retirer du carnet : jusqu'à dimanche" }),
    );
    expect(listVocabulary()).toHaveLength(1);
    expect(addAll).toBeEnabled();
    await userEvent.click(addAll);
    expect(listVocabulary()).toContainEqual(
      expect.objectContaining({ id: existing.id, translation: existing.translation }),
    );

    unmount();
    renderRead();
    const reopened = within(await screen.findByRole('region', { name: 'Mots marqués' }));
    expect(reopened.getByRole('button', { name: "Retirer du carnet : l'exposition" })).toBeEnabled();
    await userEvent.click(
      reopened.getByRole('button', { name: "Retirer la marque de « l'exposition »" }),
    );
    expect(listArticleMarks(article.id)).toEqual(["jusqu'à dimanche"]);
    expect(listVocabulary()).toHaveLength(2);
  });

  it('leaves the notebook intact when bulk save fails and lets the user retry', async () => {
    setArticleMark(article.id, 'Paris', true);
    setArticleMark(article.id, 'tour Eiffel', true);
    renderRead();
    const marks = within(await screen.findByRole('region', { name: 'Mots marqués' }));
    const addAll = marks.getByRole('button', { name: 'Tout ajouter au carnet' });
    const originalSetItem = Storage.prototype.setItem;
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (this: Storage, key: string, value: string) {
        if (key === 'frp:study-data' && JSON.parse(value).vocabulary.length > 1) {
          throw new Error('quota exceeded');
        }
        originalSetItem.call(this, key, value);
      });

    await userEvent.click(addAll);
    expect(marks.getByRole('alert')).toHaveTextContent("Impossible d'ajouter les mots marqués");
    expect(listVocabulary()).toEqual([]);
    expect(addAll).toBeEnabled();

    setItem.mockRestore();
    await userEvent.click(addAll);
    expect(marks.queryByRole('alert')).not.toBeInTheDocument();
    expect(listVocabulary()).toHaveLength(2);
    expect(addAll).toBeDisabled();
  });

  it('offers to remove the mark when the selection is already marked', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    mockSelection('Paris');

    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByTestId('article-body'));
    await userEvent.click(await screen.findByTestId('mark-word'));

    mockSelection('Paris');
    await userEvent.click(screen.getByTestId('article-body'));

    const unmark = await screen.findByTestId('unmark-word');
    expect(unmark).toHaveTextContent('Retirer la marque');
    await userEvent.click(unmark);

    expect(container.querySelector('.mark-highlight')).toBeNull();
    expect(
      screen.queryByRole('region', { name: 'Mots marqués' }),
    ).not.toBeInTheDocument();
    expect(listArticleMarks(article.id)).toEqual([]);
  });

  it('selects a highlighted word by clicking it and offers to remove the mark', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    Object.defineProperty(window, 'scrollY', {
      value: 640,
      writable: true,
      configurable: true,
    });
    act(() => {
      setArticleMark(article.id, 'Paris', true);
    });

    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });

    const highlight = container.querySelector<HTMLElement>('.mark-highlight');
    expect(highlight).not.toBeNull();
    await userEvent.click(highlight!);

    expect(await screen.findByTestId('unmark-word')).toHaveTextContent(
      'Retirer la marque',
    );
    expect(window.getSelection()?.toString()).toBe('Paris');
    expect(window.scrollY).toBe(640);
  });

  it('selects each real occurrence when the same marked phrase overlaps itself', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(overlappingArticle);
    act(() => {
      setArticleMark(article.id, 'très très', true);
    });

    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });

    const highlights = container.querySelectorAll<HTMLElement>(
      '.mark-highlight',
    );
    expect(highlights).toHaveLength(3);

    await userEvent.click(highlights[0]);
    expect(window.getSelection()?.toString()).toBe('Très très');
    expect(await screen.findByTestId('unmark-word')).toHaveTextContent(
      'Retirer la marque',
    );

    await userEvent.click(highlights[2]);
    expect(window.getSelection()?.toString()).toBe('très très');
    expect(screen.getByTestId('unmark-word')).toHaveTextContent(
      'Retirer la marque',
    );
  });

  it('selects a whole marked phrase across glossary markup from its highlighted part', async () => {
    act(() => {
      setArticleMark(article.id, 'est situé à', true);
    });

    renderRead();
    await screen.findByRole('heading', { name: article.title });

    const termButton = screen.getByRole('button', {
      name: 'situé : 位于，坐落在',
    });
    const markedPart =
      termButton.querySelector<HTMLElement>('.mark-highlight');
    expect(markedPart).not.toBeNull();

    await userEvent.click(markedPart!);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByTestId('unmark-word')).toBeInTheDocument();
    expect(window.getSelection()?.toString()).toBe('est situé à');
  });

  it('selects a fully marked glossary word instead of opening its explanation', async () => {
    act(() => {
      setArticleMark(article.id, 'situé', true);
    });

    renderRead();
    await screen.findByRole('heading', { name: article.title });

    await userEvent.click(
      screen.getByRole('button', { name: 'situé : 位于，坐落在' }),
    );

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByTestId('unmark-word')).toBeInTheDocument();
    expect(window.getSelection()?.toString()).toBe('situé');
  });

  it('keeps marks after reopening the article and removes them from the chip', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    mockSelection('Paris');

    const first = renderRead();
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByTestId('article-body'));
    await userEvent.click(await screen.findByTestId('mark-word'));
    first.unmount();

    const reopened = renderRead();
    await screen.findByRole('heading', { name: article.title });
    expect(reopened.container.querySelectorAll('.mark-highlight')).toHaveLength(
      2,
    );

    const markedRegion = screen.getByRole('region', {
      name: 'Mots marqués',
    });
    await userEvent.click(
      within(markedRegion).getByRole('button', {
        name: 'Retirer la marque de « Paris »',
      }),
    );

    expect(reopened.container.querySelector('.mark-highlight')).toBeNull();
    expect(listArticleMarks(article.id)).toEqual([]);
  });

  it('keeps the selection and reports a mark save failure', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    mockSelection('Paris');

    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByTestId('article-body'));

    const originalSetItem = Storage.prototype.setItem;
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(function (
        this: Storage,
        key: string,
        value: string,
      ) {
        if (key === 'frp:study-data') {
          throw new Error('quota exceeded');
        }
        originalSetItem.call(this, key, value);
      });

    await userEvent.click(await screen.findByTestId('mark-word'));

    expect(screen.getByRole('alert')).toHaveTextContent(
      "Impossible d'enregistrer la marque. Réessayez.",
    );
    expect(screen.getByTestId('mark-word')).toBeInTheDocument();
    expect(container.querySelector('.mark-highlight')).toBeNull();
    expect(listArticleMarks(article.id)).toEqual([]);

    setItem.mockRestore();
    await userEvent.click(screen.getByTestId('mark-word'));

    expect(container.querySelectorAll('.mark-highlight')).toHaveLength(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('localizes the shared mark actions into Chinese', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    await act(async () => {
      await i18n.changeLanguage('zh');
    });
    mockSelection('Paris');

    renderRead();
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(screen.getByTestId('article-body'));

    await userEvent.click(
      await screen.findByRole('button', { name: '标记' }),
    );

    mockSelection('Paris');
    await userEvent.click(screen.getByTestId('article-body'));

    expect(
      await screen.findByRole('button', { name: '取消标记' }),
    ).toBeInTheDocument();
    const markedRegion = screen.getByRole('region', {
      name: '已标记词语',
    });
    expect(
      within(markedRegion).getByRole('button', {
        name: '取消标记“Paris”',
      }),
    ).toBeInTheDocument();
  });

  it('ignores selections inside the Chinese translation layer', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);

    renderRead();
    await screen.findByRole('heading', { name: article.title });
    await userEvent.click(
      screen.getByRole('button', { name: 'Traduction chinoise' }),
    );

    mockSelection('巴黎', () => document.querySelector('.sentence-zh'));
    await userEvent.click(screen.getByTestId('article-body'));

    expect(screen.queryByTestId('mark-word')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unmark-word')).not.toBeInTheDocument();
  });

  it('lets a selection cross marked and glossary spans without moving the page', async () => {
    vi.mocked(resolveArticleById).mockResolvedValue(highlightArticle);
    Object.defineProperty(window, 'scrollY', {
      value: 640,
      writable: true,
      configurable: true,
    });

    const { container } = renderRead();
    await screen.findByRole('heading', { name: article.title });
    act(() => {
      setArticleMark(article.id, 'Paris', true);
    });
    await waitFor(() => {
      expect(container.querySelector('.mark-highlight')).not.toBeNull();
    });

    const sentence = container.querySelector('.sentence-fr');
    const firstMark = sentence?.querySelector('.mark-highlight');
    const followingSpan = firstMark?.parentElement?.nextElementSibling;
    expect(firstMark?.firstChild).not.toBeNull();
    expect(followingSpan?.firstChild).not.toBeNull();

    const range = document.createRange();
    range.setStart(firstMark!.firstChild!, 0);
    range.setEnd(followingSpan!.firstChild!, 7);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    act(() => {
      screen
        .getByTestId('article-body')
        .dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });

    const mark = await screen.findByTestId('mark-word');
    expect(mark).toHaveTextContent('Marquer');
    await userEvent.click(mark);

    expect(window.scrollY).toBe(640);
    expect(screen.getByTestId('article-body')).toHaveTextContent(
      'Paris attire les visiteurs. La tour Eiffel est situé à Paris.',
    );
    expect(listArticleMarks(article.id)).toEqual(
      expect.arrayContaining(['Paris', 'Paris attire']),
    );
  });
});
