/*
    QRCraftly
    Copyright (C) 2026 fderuiter

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { ArticleHeading, ArticleLayout } from '@/components/ArticleLayout';
import { PrerenderedContentSlot } from '@/components/ui/PrerenderedContentSlot';
import { editorialLinkClasses } from '@/components/ui/styles';
import type { GuideArticleContent, GuideBlock } from '@/data/guides';
import type { GuideArticleMeta } from '@/data/pageProseBuilder';
import { hasFullPageContent, usePageContent } from '@/data/PageContentContext';
import { getRepositoryIssueUrl, getRepositorySourceUrl, REPOSITORY_URL } from '@/data/repository';
import { isDangerousUrl } from '@/packages/core/url';

const INLINE_PATTERN = /`([^`\n]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
const CODE_PATTERN = /`([^`\n]+)`/g;
const LINK_CLASSES = editorialLinkClasses('inline');
const STANDALONE_LINK_CLASSES = editorialLinkClasses('standalone', 'underline');
const INLINE_CODE_CLASSES = 'rounded-sm bg-surface-hover px-1.5 py-0.5 font-mono text-sm text-fg';
const LIST_CLASSES = 'my-3 space-y-1.5 pl-6';

function renderCodeSpans(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(CODE_PATTERN)) {
    const [whole, code] = match;
    if (match.index > from) {
      nodes.push(text.slice(from, match.index));
    }
    nodes.push(
      <code key={`${keyPrefix}-${match.index}`} className={INLINE_CODE_CLASSES}>
        {code}
      </code>
    );
    from = match.index + whole.length;
  }
  if (from < text.length || nodes.length === 0) {
    nodes.push(text.slice(from));
  }
  return nodes;
}

/**
 * Turns single-backtick `` `code` `` spans into styled `<code>` elements and `[label](href)` links
 * into anchors. A link with a script or data address is shown without an anchor.
 * @param text - Text with optional inline code spans and links.
 * @returns Text, inline code, and anchor nodes.
 */
export function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(INLINE_PATTERN)) {
    const [whole, code, label, href] = match;
    nodes.push(text.slice(from, match.index));
    if (code !== undefined) {
      nodes.push(
        <code key={match.index} className={INLINE_CODE_CLASSES}>
          {code}
        </code>
      );
    } else if (!isDangerousUrl(href)) {
      const isExternal = /^https?:\/\//i.test(href);
      nodes.push(
        <a
          key={match.index}
          href={href}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noopener noreferrer' : undefined}
          className={LINK_CLASSES}
        >
          {renderCodeSpans(label, String(match.index))}
        </a>
      );
    } else {
      nodes.push(...renderCodeSpans(label, String(match.index)));
    }
    from = match.index + whole.length;
  }
  nodes.push(text.slice(from));
  return nodes;
}

function CopyButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      data-copy-code="true"
      onClick={() => void handleCopy()}
      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-fg-soft transition-colors hover:bg-surface-raised hover:text-fg"
      aria-label={copied ? 'Code copied to clipboard' : 'Copy code to clipboard'}
    >
      {copied ? (
        <>
          <Check className="size-3.5 text-success" aria-hidden="true" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="size-3.5" aria-hidden="true" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

function CodeBlock({ code, language, title }: { code: string; language?: string; title?: string }) {
  return (
    <div data-code-block="true" className="my-4 overflow-hidden rounded-xl border border-line bg-surface-sunken text-sm">
      <div className="flex items-center justify-between border-b border-line bg-surface px-4 py-2 font-mono text-xs text-fg-muted">
        <span>{title || language || 'Code'}</span>
        <CopyButton code={code} />
      </div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div tabIndex={0} role="region" aria-label={title || `${language || 'Code'} snippet`} className="w-0 min-w-full overflow-x-auto p-4">
        <pre className="font-mono text-xs leading-relaxed text-fg sm:text-sm">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
}

function Block({ block }: { block: GuideBlock }) {
  switch (block.type) {
    case 'p':
      return <p className="my-3 leading-relaxed">{renderInline(block.text)}</p>;
    case 'code':
      return <CodeBlock code={block.code} language={block.language} title={block.title} />;
    case 'ul':
      return (
        <ul className={`${LIST_CLASSES} list-disc`}>
          {block.items.map((item) => (
            <li key={item}>{renderInline(item)}</li>
          ))}
        </ul>
      );
    case 'ol':
      return (
        <ol className={`${LIST_CLASSES} list-decimal`}>
          {block.items.map((item) => (
            <li key={item}>{renderInline(item)}</li>
          ))}
        </ol>
      );
    case 'note':
      return (
        <aside className="my-4 rounded-xl border border-line bg-surface-sunken p-4 text-sm">
          <p className="mb-1 font-semibold text-fg">{block.title}</p>
          <p className="leading-relaxed">{renderInline(block.text)}</p>
        </aside>
      );
    case 'table':
      return (
        // A scrollable region must be focusable so keyboard users can scroll it (axe: scrollable-region-focusable).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div tabIndex={0} role="region" aria-label={block.caption} className="my-4 w-0 min-w-full overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-lg text-left text-sm">
            <caption className="sr-only">{block.caption}</caption>
            <thead className="bg-surface-sunken text-fg">
              <tr>
                {block.head.map((cell) => (
                  <th key={cell} scope="col" className="px-3 py-2 font-semibold">
                    {renderInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row) => (
                <tr key={row[0]} className="border-t border-line-subtle align-top">
                  {row.map((cell, index) =>
                    index === 0 ? (
                      <th key={cell} scope="row" className="px-3 py-2 font-medium text-fg">
                        {renderInline(cell)}
                      </th>
                    ) : (
                      <td key={cell} className="px-3 py-2">
                        {renderInline(cell)}
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** Formats a `YYYY-MM-DD` date as "3 October 2026" in UTC, so it reads the same in every time zone. */
export function formatGuideDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

const copyResetTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

function scheduleCopyReset(el: Element, reset: () => void): void {
  const prev = copyResetTimers.get(el);
  if (prev !== undefined) clearTimeout(prev);
  copyResetTimers.set(
    el,
    setTimeout(() => {
      reset();
      copyResetTimers.delete(el);
    }, 2000),
  );
}

/**
 * Delegated click handler for prerendered guide articles preserved across hydration.
 * Keeps `CopyButton` and `ArticleHeading` copy-link anchors interactive without serializing
 * `guide.sections` or running `renderInline()` in the browser.
 * @param event - Native click event from the preserved article slot.
 */
function handlePreservedGuideClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || typeof navigator === 'undefined' || !navigator.clipboard) return;

  const copyButton = target.closest<HTMLButtonElement>('button[data-copy-code="true"]');
  if (copyButton) {
    const code = copyButton.closest('[data-code-block="true"]')?.querySelector('pre code')?.textContent;
    if (code === undefined || code === null) return;
    void navigator.clipboard.writeText(code).then(
      () => {
        copyButton.setAttribute('aria-label', 'Code copied to clipboard');
        const label = copyButton.querySelector('span');
        if (label) label.textContent = 'Copied';
        scheduleCopyReset(copyButton, () => {
          copyButton.setAttribute('aria-label', 'Copy code to clipboard');
          if (label) label.textContent = 'Copy';
        });
      },
      () => undefined,
    );
    return;
  }

  const sectionLink = target.closest<HTMLAnchorElement>('a[data-copy-section-link]');
  const id = sectionLink?.getAttribute('data-copy-section-link');
  if (!sectionLink || !id) return;
  const url = `${window.location.origin}${window.location.pathname}#${id}`;
  void navigator.clipboard.writeText(url).then(
    () => {
      const status = sectionLink.closest('.group')?.querySelector<HTMLElement>('[role="status"]');
      if (status) {
        status.textContent = 'Link copied';
        scheduleCopyReset(status, () => {
          status.textContent = '';
        });
      }
    },
    () => undefined,
  );
}

function GuideArticleLead({ meta }: { meta: GuideArticleMeta }) {
  const updated = meta.dateModified !== meta.datePublished;
  return (
    <>
      {meta.lead}
      <span className="mt-4 block text-sm text-fg-muted">
        By {meta.author} · Published <time dateTime={meta.datePublished}>{formatGuideDate(meta.datePublished)}</time>
        {updated && (
          <>
            {' '}
            · Updated <time dateTime={meta.dateModified}>{formatGuideDate(meta.dateModified)}</time>
          </>
        )}{' '}
        · {meta.minutes} min read
      </span>
    </>
  );
}

function GuideArticleBody({ article }: { article: GuideArticleContent }) {
  const { guide, related } = article;
  const resolvedSourceLinks =
    guide.sourceLinks.length > 0
      ? guide.sourceLinks.map((link) => ({
          label: link.label,
          href: getRepositorySourceUrl(link),
        }))
      : [{ label: 'QRCraftly on GitHub', href: REPOSITORY_URL }];
  const safeSourceLinks = resolvedSourceLinks.filter((link) => !isDangerousUrl(link.href));
  const issueHref = getRepositoryIssueUrl();

  return (
    <>
      {guide.sections.map((section) => (
        <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="mb-10 scroll-mt-6">
          <ArticleHeading id={section.id}>
            <span id={`${section.id}-title`}>{section.heading}</span>
          </ArticleHeading>
          {section.blocks.map((block, index) => (
            <Block key={index} block={block} />
          ))}
        </section>
      ))}

      <section id="sources" aria-labelledby="sources-title" className="mb-10 scroll-mt-6">
        <ArticleHeading id="sources">
          <span id="sources-title">Sources</span>
        </ArticleHeading>
        <ul className="my-3 list-none space-y-3 text-sm">
          {guide.sources.map((source) => {
            if (!isDangerousUrl(source.url)) {
              return (
                <li key={source.url}>
                  <a href={source.url} rel="noopener noreferrer" className={STANDALONE_LINK_CLASSES}>
                    {source.label}
                  </a>
                  <span className="mt-0.5 block text-fg-muted">{source.supports}</span>
                </li>
              );
            }
            return null;
          })}
        </ul>
      </section>

      {related.length > 0 && (
        <nav aria-labelledby="related-guides-title" className="mb-6">
          <h2 id="related-guides-title" className="mb-3 text-2xl font-bold text-fg">
            Keep reading
          </h2>
          <ul className="list-none space-y-2 text-sm">
            {related.map((other) => {
              const href = `/guides/${other.slug}`;
              if (!isDangerousUrl(href)) {
                return (
                  <li key={other.slug}>
                    <a href={href} className={STANDALONE_LINK_CLASSES}>
                      {other.title}
                    </a>
                  </li>
                );
              }
              return null;
            })}
            <li>
              <a href="/guides" className={STANDALONE_LINK_CLASSES}>
                All guides
              </a>
            </li>
          </ul>
        </nav>
      )}

      {(safeSourceLinks.length > 0 || !isDangerousUrl(issueHref)) && (
        <div className="mt-8 border-t border-line-subtle pt-4 text-sm text-fg-muted">
          <p className="leading-relaxed">
            Open source (GNU AGPL-3.0): inspect{' '}
            {safeSourceLinks.map((link, index) => (
              <Fragment key={link.href}>
                {index > 0 && (index === safeSourceLinks.length - 1 ? ' and ' : ', ')}
                {!isDangerousUrl(link.href) && (
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={LINK_CLASSES}
                  >
                    {link.label}
                  </a>
                )}
              </Fragment>
            ))}
            {!isDangerousUrl(issueHref) && (
              <>
                {' · '}
                <a
                  href={issueHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={LINK_CLASSES}
                >
                  Report a documentation issue
                </a>
              </>
            )}
          </p>
        </div>
      )}
    </>
  );
}

function buildGuideMeta(article: GuideArticleContent): GuideArticleMeta {
  const { guide, author, minutes } = article;
  return {
    slug: guide.slug,
    title: guide.title,
    lead: guide.lead,
    author,
    datePublished: guide.datePublished,
    dateModified: guide.dateModified,
    minutes,
    sections: [...guide.sections.map(({ id, heading }) => ({ id, label: heading })), { id: 'sources', label: 'Sources' }],
  };
}

/**
 * A guide from the `/guides` hub (#1038): heading, a visible byline with its dates, a table of
 * contents, the body, the sources it rests on and links to related guides. Head renders its
 * `Article` data.
 * @internal
 * @param props - Component properties.
 * @param props.article - The guide to show, with its byline, reading time and related guides.
 * @returns The article.
 */
export function GuideArticle({ article }: { article: GuideArticleContent }) {
  const meta = buildGuideMeta(article);

  return (
    <ArticleLayout
      pageId={`guides/${meta.slug}`}
      title={meta.title}
      lead={<GuideArticleLead meta={meta} />}
      sections={meta.sections}
    >
      <div className="text-base text-fg-soft">
        <GuideArticleBody article={article} />
      </div>
    </ArticleLayout>
  );
}

/**
 * The guide of the page being rendered, from its prerendered content (#1597), so a guide page
 * ships only its own article. During SSR full prose is rendered into the HTML; during initial
 * client hydration the prerendered body is preserved without running `renderInline()`, and on
 * client-side SPA navigation the target guide's prose chunk loads lazily.
 * @returns The article, or nothing outside a guide page.
 */
export function CurrentGuideArticle() {
  const page = usePageContent();
  const [contentVersion, setContentVersion] = useState(0);
  const bumpContentVersion = useCallback(() => setContentVersion((v) => v + 1), []);

  const fullPage = hasFullPageContent(page) ? page : null;
  const meta = page?.articleMeta ?? (fullPage?.article ? buildGuideMeta(fullPage.article) : undefined);

  if (!meta) return null;

  const routeId = `guides/${meta.slug}`;

  return (
    <ArticleLayout
      pageId={routeId}
      title={meta.title}
      lead={<GuideArticleLead meta={meta} />}
      sections={meta.sections}
      contentVersion={contentVersion}
    >
      <PrerenderedContentSlot
        key={routeId}
        id="guide-article-body"
        routeId={routeId}
        className="text-base text-fg-soft"
        serverContent={fullPage}
        render={(content) => (content.article ? <GuideArticleBody article={content.article} /> : null)}
        onPreservedClick={handlePreservedGuideClick}
        onLazyContentReady={bumpContentVersion}
      />
    </ArticleLayout>
  );
}
