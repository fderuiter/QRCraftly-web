import { statSync } from 'node:fs';
import path from 'node:path';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../../tests/utils/axe';
import { auxiliaryRegistry } from '@/data/contentRegistry';
import { getGuideArticle, guides, readingMinutes } from '@/data/guides';
import { getRepositoryIssueUrl, getRepositorySourceUrl, getRepositoryTreeUrl, REPOSITORY_URL } from '@/data/repository';
import { PageContentContext } from '@/data/PageContentContext';
import { generateGuideIndexSchema, generateGuideSchema } from '@/utils/schemaGenerator';
import { CurrentGuideArticle, GuideArticle, formatGuideDate, renderInline } from './GuideArticle';

describe('guides data', () => {
  it('has unique slugs, registry entries and resolvable related links', () => {
    const slugs = guides.map((guide) => guide.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const guide of guides) {
      const entry = auxiliaryRegistry[`guides/${guide.slug}`];
      expect(entry?.seoTitle).toBe(guide.seoTitle);
      expect(entry?.description).toBe(guide.description);
      expect(entry?.name).toBe(guide.shortTitle);
      expect(guide.sources.length).toBeGreaterThan(0);
      expect(guide.dateModified >= guide.datePublished).toBe(true);
      expect(readingMinutes(guide)).toBeGreaterThan(0);
      for (const related of guide.related) expect(slugs).toContain(related);
      for (const source of guide.sources) {
        expect(source.url.startsWith('https://')).toBe(true);
      }
    }
    const devGuide = guides.find((guide) => guide.slug === 'developer-integration-guide');
    expect(devGuide?.sources.some((source) => source.url === REPOSITORY_URL)).toBe(true);
    const introBlock = devGuide?.sections[0]?.blocks[0];
    expect(introBlock?.type === 'p' && introBlock.text.includes(REPOSITORY_URL)).toBe(true);
  });

  it('keeps every section id unique within a guide', () => {
    for (const guide of guides) {
      const ids = guide.sections.map((section) => section.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe('GuideArticle', () => {
  it('renders the title, byline, sections and sources without axe violations', async () => {
    const guide = guides[0];
    const { container } = render(<GuideArticle article={getGuideArticle(guide.slug)!} />);
    const heading = screen.getByRole('heading', { level: 1, name: guide.title });
    expect(heading).toBeInTheDocument();
    const breadcrumbs = screen.getAllByRole('navigation', { name: 'Breadcrumb' });
    expect(breadcrumbs).toHaveLength(1);
    expect(breadcrumbs[0].compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Sources' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Copy link to Sources' })).toHaveAttribute('href', '#sources');
    expect(screen.getByText(new RegExp(`${readingMinutes(guide)} min read`))).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders the qr-code-customization-parameters guide without axe violations', async () => {
    const article = getGuideArticle('qr-code-customization-parameters')!;
    expect(article).toBeDefined();
    const { container } = render(<GuideArticle article={article} />);
    expect(screen.getByRole('heading', { level: 1, name: article.guide.title })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders the qr-code-export-and-wallet-options guide without axe violations', async () => {
    const article = getGuideArticle('qr-code-export-and-wallet-options')!;
    expect(article).toBeDefined();
    const { container } = render(<GuideArticle article={article} />);
    expect(screen.getByRole('heading', { level: 1, name: article.guide.title })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('links the related guides it is given (#1597)', () => {
    const article = getGuideArticle(guides[0].slug)!;
    render(<GuideArticle article={article} />);
    expect(article.related.length).toBeGreaterThan(0);
    for (const other of article.related) {
      expect(screen.getByRole('link', { name: other.title })).toHaveAttribute('href', `/guides/${other.slug}`);
    }
  });

  it('renders the page\'s own article from its prerendered content (#1597)', () => {
    const article = getGuideArticle(guides[1].slug)!;
    render(
      <PageContentContext.Provider value={{ id: `guides/${article.guide.slug}`, title: article.guide.seoTitle, related: [], article }}>
        <CurrentGuideArticle />
      </PageContentContext.Provider>
    );
    expect(screen.getByRole('heading', { level: 1, name: article.guide.title })).toBeInTheDocument();
  });

  it('renders nothing outside a guide page', () => {
    const { container } = render(<CurrentGuideArticle />);
    expect(container).toBeEmptyDOMElement();
  });

  it('formats dates in UTC', () => {
    expect(formatGuideDate('2026-10-03')).toBe('3 October 2026');
  });

  it('turns safe links into anchors and drops dangerous ones to plain text', () => {
    render(
      <p>
        {renderInline(
          'See [home](/guides), [`codeLink`](/arcade), `[literal](javascript:alert(1))`, and [bad](javascript:alert(1)) or [dataBad](data:text/html,hi).'
        )}
      </p>
    );
    expect(screen.getByRole('link', { name: 'home' })).toHaveAttribute('href', '/guides');
    const codeLink = screen.getByRole('link', { name: 'codeLink' });
    expect(codeLink).toHaveAttribute('href', '/arcade');
    expect(codeLink.querySelector('code')?.textContent).toBe('codeLink');
    expect(screen.queryByRole('link', { name: 'bad' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'dataBad' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'literal' })).toBeNull();
    expect(screen.getByText('[literal](javascript:alert(1))').tagName).toBe('CODE');
    expect(screen.getByText(/bad/)).toBeInTheDocument();
  });

  it('renders single-backtick spans as styled inline code and leaves zero literal backticks across all guides', async () => {
    for (const guide of guides) {
      const { container, unmount } = render(<GuideArticle article={getGuideArticle(guide.slug)!} />);
      const clone = container.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('pre').forEach((pre) => pre.remove());
      expect(clone.textContent ?? '').not.toContain('`');
      unmount();
    }

    const devArticle = getGuideArticle('developer-integration-guide')!;
    const { container: darkWrapper } = render(
      <div className="dark">
        <GuideArticle article={devArticle} />
      </div>
    );
    const inlineCodes = Array.from(darkWrapper.querySelectorAll('code')).filter(
      (el) => !el.closest('pre')
    );
    expect(inlineCodes.length).toBeGreaterThan(20);
    expect(inlineCodes.some((el) => el.textContent === 'loadQrEncoder')).toBe(true);
    expect(inlineCodes.some((el) => el.textContent === 'moduleCount')).toBe(true);
    expect(await axe(darkWrapper)).toHaveNoViolations();
  });

  it('renders code blocks with copy buttons and triggers clipboard write without axe violations', async () => {
    const article = getGuideArticle('developer-integration-guide')!;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      writable: true,
      configurable: true,
    });

    const { container } = render(<GuideArticle article={article} />);
    const copyButtons = screen.getAllByRole('button', { name: /Copy code to clipboard/i });
    expect(copyButtons.length).toBeGreaterThan(0);

    await act(async () => {
      copyButtons[0].click();
    });
    expect(writeText).toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders an open-source footer with verified source links and issue link across every guide', () => {
    const issueUrl = getRepositoryIssueUrl();
    for (const guide of guides) {
      expect(guide.sourceLinks.length, `${guide.slug} missing sourceLinks`).toBeGreaterThan(0);
      const { unmount } = render(<GuideArticle article={getGuideArticle(guide.slug)!} />);
      const issueLink = screen.getByRole('link', { name: 'Report a documentation issue' });
      expect(issueLink).toHaveAttribute('href', issueUrl);
      expect(issueLink).toHaveAttribute('target', '_blank');
      expect(issueLink).toHaveAttribute('rel', 'noopener noreferrer');

      for (const sourceLink of guide.sourceLinks) {
        const label = sourceLink.label.trim();
        const subpath = sourceLink.subpath?.trim() ?? '';
        expect(label.length, `${guide.slug} empty sourceLink.label`).toBeGreaterThan(0);
        expect(subpath.length, `${guide.slug} empty sourceLink.subpath`).toBeGreaterThan(0);

        const targetPath = path.join(import.meta.dirname, '..', '..', ...subpath.split('/'));
        const stats = statSync(targetPath);
        if (sourceLink.kind === 'blob') {
          expect(stats.isFile(), `${guide.slug} subpath ${subpath} is not a file`).toBe(true);
        } else {
          expect(stats.isDirectory(), `${guide.slug} subpath ${subpath} is not a directory`).toBe(true);
        }

        const matches = screen.getAllByRole('link', { name: sourceLink.label });
        expect(matches.some((el) => el.getAttribute('href') === getRepositorySourceUrl(sourceLink))).toBe(true);
        for (const el of matches) {
          expect(el).toHaveAttribute('target', '_blank');
          expect(el).toHaveAttribute('rel', 'noopener noreferrer');
        }
      }
      unmount();
    }
  });

  it('falls back to REPOSITORY_URL when an article has an empty sourceLinks array', () => {
    const baseArticle = getGuideArticle(guides[0].slug)!;
    render(
      <GuideArticle
        article={{
          ...baseArticle,
          guide: {
            ...baseArticle.guide,
            sourceLinks: [],
          },
        }}
      />
    );
    const repoLink = screen.getByRole('link', { name: 'QRCraftly on GitHub' });
    expect(repoLink).toHaveAttribute('href', REPOSITORY_URL);
    expect(repoLink).toHaveAttribute('target', '_blank');
    expect(repoLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('links inline crates and packages in error-correction and quishing guides', () => {
    const ecArticle = getGuideArticle('qr-code-error-correction-explained')!;
    const { unmount } = render(<GuideArticle article={ecArticle} />);
    const encodeLinks = screen.getAllByRole('link', { name: 'crates/qr-encode' });
    const decodeLinks = screen.getAllByRole('link', { name: 'crates/qr-decode' });
    expect(encodeLinks.length).toBeGreaterThanOrEqual(2);
    expect(decodeLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of encodeLinks) {
      expect(link).toHaveAttribute('href', getRepositoryTreeUrl('crates/qr-encode'));
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    for (const link of decodeLinks) {
      expect(link).toHaveAttribute('href', getRepositoryTreeUrl('crates/qr-decode'));
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    unmount();

    const quishingArticle = getGuideArticle('qr-code-scams-quishing')!;
    render(<GuideArticle article={quishingArticle} />);
    const linkSafetyLinks = screen.getAllByRole('link', { name: 'src/packages/link-safety' });
    expect(linkSafetyLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of linkSafetyLinks) {
      expect(link).toHaveAttribute('href', getRepositoryTreeUrl('src/packages/link-safety'));
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });
});

describe('guide schema', () => {
  it('describes an Article authored by the organization', () => {
    const guide = guides[0];
    const [article] = generateGuideSchema(guide, 'https://qrcraftly.com')['@graph'] as Array<Record<string, unknown>>;
    expect(article['@type']).toBe('Article');
    expect(article.author).toEqual({ '@id': 'https://qrcraftly.com/#organization' });
    expect(article.dateModified).toBe(guide.dateModified);
  });

  it('describes the index as a collection page', () => {
    const [page] = generateGuideIndexSchema('Guides', 'https://qrcraftly.com')['@graph'] as Array<Record<string, unknown>>;
    expect(page['@type']).toBe('CollectionPage');
  });
});

describe('CurrentGuideArticle hydration preservation', () => {
  it('preserves prerendered guide HTML on initial hydration and keeps CopyButton and section copy-link interactive', async () => {
    const { renderToString } = await import('react-dom/server');
    const { buildPageContent, toClientPageContent } = await import('@/data/pageProseBuilder');
    const { fireEvent } = await import('@testing-library/react');

    const fullPage = buildPageContent({ urlPathname: '/guides/developer-integration-guide' });
    const clientPage = toClientPageContent(fullPage);

    const ssrHtml = renderToString(
      <PageContentContext.Provider value={fullPage}>
        <CurrentGuideArticle />
      </PageContentContext.Provider>,
    );

    const container = document.createElement('div');
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { unmount } = render(
      <PageContentContext.Provider value={clientPage}>
        <CurrentGuideArticle />
      </PageContentContext.Provider>,
      { container, hydrate: true },
    );

    const copyButton = container.querySelector<HTMLButtonElement>('button[data-copy-code="true"]');
    expect(copyButton).not.toBeNull();
    await act(async () => {
      fireEvent.click(copyButton!);
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(copyButton?.getAttribute('aria-label')).toBe('Code copied to clipboard');

    const sectionLink = container.querySelector<HTMLAnchorElement>('a[data-copy-section-link]');
    expect(sectionLink).not.toBeNull();
    await act(async () => {
      fireEvent.click(sectionLink!);
    });
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText.mock.calls[1]?.[0]).toContain(`#${sectionLink?.getAttribute('data-copy-section-link')}`);

    unmount();
    container.remove();
  });
});
