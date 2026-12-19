import { useContext } from 'react';
import { PageCopyContext } from '@/data/copy/PageCopyContext';
import type { ToolCopy } from '@/data/copy/types';
import { hasFullPageContent, PageContentContext, usePageContent } from '@/data/PageContentContext';
import type { PageContent } from '@/data/pageProseBuilder';
import { getGuideFaqs } from '@/data/guideFaqs';
import { getRepositoryTreeUrl } from '@/data/repository';
import { isDangerousUrl } from '@/packages/core/url';
import { Breadcrumbs } from './Breadcrumbs';
import { GuideLinks } from './GuideLinks';
import { PrerenderedContentSlot } from './ui/PrerenderedContentSlot';
import { SectionHeading } from './ui/SectionHeading';
import { Accordion, AccordionItem } from './ui/Accordion';

interface SidebarContentProps {
  toolId: string;
  /** Whether to render the breadcrumb trail above the content sections (default `true`). */
  showBreadcrumbs?: boolean;
}

/**
 * Builds the overview heading for a registry entry without doubling a leading "About"
 * (for example "About QRCraftly" stays as is instead of becoming "About About QRCraftly").
 * @param name - Registry display name.
 * @returns The section heading.
 */
export function getAboutHeading(name: string): string {
  return /^about\b/i.test(name.trim()) ? name.trim() : `About ${name}`;
}

/**
 * Toggles a prerendered `AccordionItem` disclosure button and its controlled panel in place.
 * @param button - The disclosure button element.
 * @param open - Desired expanded state.
 */
function setPreservedAccordionOpen(button: HTMLButtonElement, open: boolean): void {
  const panelId = button.getAttribute('aria-controls');
  if (!panelId) return;
  const panel = document.getElementById(panelId);
  if (!panel) return;
  button.setAttribute('aria-expanded', String(open));
  button.classList.toggle('rounded-b-none', open);
  const chevron = button.querySelector('svg');
  if (chevron) chevron.classList.toggle('rotate-180', open);
  panel.hidden = !open;
}

/**
 * Delegated click handler for prerendered FAQ `AccordionItem` controls preserved across hydration.
 * @param event - Native click event inside the preserved sidebar slot.
 */
function handlePreservedSidebarClick(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null;
  const button = target?.closest<HTMLButtonElement>('button[aria-controls][aria-expanded]');
  if (!button) return;
  const isOpen = button.getAttribute('aria-expanded') === 'true';
  setPreservedAccordionOpen(button, !isOpen);
}

/**
 * Opens any collapsed prerendered FAQ panel containing the current URL hash target.
 * @param root - Preserved sidebar root element.
 * @returns Cleanup removing the `hashchange` listener.
 */
function mountPreservedAccordionHash(root: HTMLElement): () => void {
  const openForHash = () => {
    const rawHash = window.location.hash.slice(1);
    if (!rawHash) return;
    let targetId: string;
    try {
      targetId = decodeURIComponent(rawHash);
    } catch {
      return;
    }
    const target = targetId ? document.getElementById(targetId) : null;
    if (!target || !root.contains(target)) return;
    const panel = target.closest<HTMLElement>('[role="region"][id]');
    if (!panel || !panel.hidden) return;
    const button = root.querySelector<HTMLButtonElement>(`button[aria-controls="${CSS.escape(panel.id)}"]`);
    if (!button) return;
    setPreservedAccordionOpen(button, true);
    requestAnimationFrame(() => target.scrollIntoView());
    panel.addEventListener('transitionend', () => target.scrollIntoView(), { once: true });
  };
  openForHash();
  window.addEventListener('hashchange', openForHash);
  return () => window.removeEventListener('hashchange', openForHash);
}

function SidebarContentBody({
  page,
  copy,
  toolId,
  showBreadcrumbs,
}: {
  page: PageContent;
  copy: ToolCopy;
  toolId: string;
  showBreadcrumbs: boolean;
}) {
  const content = page.tool;
  if (!content) return null;

  const effectiveCopy = copy.howTo || copy.faqs ? copy : (page.landing ?? copy);
  const displayFaqs = effectiveCopy.faqs ?? [];

  const { example, related, gallery, guide } = page;
  // Background reading lives in the FAQ, below the tool, so it never sits in the way (#1354).
  const guideFaqs = guide ? getGuideFaqs(guide) : [];
  const intro = content.intro ?? guide?.intro;
  let sourceAttributionLink = null;
  if (content.sourceAttribution) {
    const sourceHref = getRepositoryTreeUrl(content.sourceAttribution.subpath);
    if (!isDangerousUrl(sourceHref)) {
      sourceAttributionLink = (
        <a
          href={sourceHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-6 items-center text-sm font-semibold text-accent underline-offset-2 hover:underline"
        >
          {content.sourceAttribution.label}
        </a>
      );
    }
  }

  return (
    <PageContentContext.Provider value={page}>
      {showBreadcrumbs && <Breadcrumbs pageId={toolId} />}

      {intro && (
        <section className="mb-10">
          <h2 className="mb-3 text-2xl font-bold text-fg">A QR code generator that stays free</h2>
          <p className="mb-3 text-sm leading-relaxed">{intro}</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="/free-forever" className="inline-flex min-h-6 items-center text-sm font-semibold text-accent underline-offset-2 hover:underline">
              Read the no-ads pledge
            </a>
            {sourceAttributionLink}
          </div>
        </section>
      )}

      {content.name && content.name !== 'QRCraftly' && (
        <section className="mb-10">
          <h2 className="mb-3 text-2xl font-bold text-fg">{getAboutHeading(content.name)}</h2>
          {content.description && !guide && <p className="mb-4 text-sm leading-relaxed">{content.description}</p>}
          {example && (
            <img
              src={example.src}
              alt={example.alt}
              width={160}
              height={160}
              loading="lazy"
              decoding="async"
              className="mb-4 size-40 rounded-lg border border-line bg-surface"
            />
          )}
          {content.features && content.features.length > 0 && (
            <>
              <SectionHeading eyebrow="Key Features" level={3} className="mt-6 mb-3" />
              <ul className="list-none space-y-2 text-sm">
                {content.features.map((feature: string, idx: number) => (
                  <li key={idx} className="flex items-start">
                    <span className="mr-2 text-accent" aria-hidden="true">•</span>
                    {feature.trim()}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!intro && sourceAttributionLink && <div className="mt-4">{sourceAttributionLink}</div>}
        </section>
      )}

      {effectiveCopy.howTo && effectiveCopy.howTo.steps && effectiveCopy.howTo.steps.length > 0 && (
        <section className="mb-10">
          <h2 className="mb-5 text-2xl font-bold text-fg">{effectiveCopy.howTo.name}</h2>
          {effectiveCopy.howTo.description && <p className="mb-5 text-sm text-fg-muted">{effectiveCopy.howTo.description}</p>}
          <div className="space-y-4">
            {effectiveCopy.howTo.steps.map((step, idx) => (
              <div key={idx} className="flex gap-4 rounded-xl border border-line bg-surface-sunken p-4">
                <div className="flex size-8 flex-shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent">
                  {idx + 1}
                </div>
                <div className="min-w-0">
                  <h3 className="mb-1 text-sm font-semibold text-fg">{step.name}</h3>
                  <p className="text-sm wrap-anywhere text-fg-muted">{step.text}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {gallery && (
        <section className="mb-10" aria-labelledby="gallery-heading">
          <h2 id="gallery-heading" className="mb-3 text-2xl font-bold text-fg">
            Examples
          </h2>
          <ul className="grid list-none gap-4 sm:grid-cols-2">
            {gallery.map((image) => (
              <li key={image.src}>
                <figure>
                  <img
                    src={image.src}
                    alt={image.alt}
                    width={396}
                    height={396}
                    loading="lazy"
                    decoding="async"
                    className="aspect-square w-full rounded-lg border border-line bg-surface"
                  />
                  <figcaption className="mt-2 text-sm text-fg-muted">{image.caption}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-fg-muted">
            Both are working codes for qrcraftly.com, made from a picture drawn in code. No AI was used.
          </p>
        </section>
      )}

      {(displayFaqs.length > 0 || guideFaqs.length > 0) && (
        <section className="mb-10">
          <h2 className="mb-5 text-2xl font-bold text-fg">Frequently Asked Questions</h2>
          <Accordion>
            {displayFaqs.map((q) => (
              <AccordionItem key={q.question} title={q.question} headingLevel={3}>
                {q.answer}
              </AccordionItem>
            ))}
            {guideFaqs.map((q) => (
              <AccordionItem key={q.question} title={q.question} headingLevel={3}>
                {q.paragraphs.map((paragraph) => (
                  <p key={paragraph} className="mb-2 last:mb-0">
                    {paragraph}
                  </p>
                ))}
                {q.items && (
                  <ul className="list-disc space-y-1 pl-5">
                    {q.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
                {q.linksToSecurity && (
                  <a href="/security" className="mt-2 inline-flex min-h-6 items-center font-semibold text-accent underline-offset-2 hover:underline">
                    How QRCraftly keeps data in your browser
                  </a>
                )}
              </AccordionItem>
            ))}
          </Accordion>
        </section>
      )}

      <GuideLinks embedded />

      {related.length > 0 && (
        <section className="mb-10" aria-labelledby="related-types-heading">
          <h2 id="related-types-heading" className="mb-3 text-2xl font-bold text-fg">
            More QR code types
          </h2>
          <ul className="list-none space-y-2 text-sm">
            {related.map((relatedPage) => {
              if (!isDangerousUrl(relatedPage.href)) {
                return (
                  <li key={relatedPage.id}>
                    <a href={relatedPage.href} className="inline-flex min-h-6 items-center font-semibold text-accent underline-offset-2 hover:underline">
                      {relatedPage.name}
                    </a>
                  </li>
                );
              }
              return null;
            })}
          </ul>
        </section>
      )}
    </PageContentContext.Provider>
  );
}

/**
 * Renders the overview, how-to and FAQ sections for a tool's registry entry.
 * During SSR full prose is rendered into the HTML; during initial client hydration the
 * prerendered DOM is preserved with delegated FAQ disclosure interactivity, and during
 * client-side SPA navigation the target route's prose loads lazily.
 * @param root0 - Component properties.
 * @param root0.toolId - Content registry id.
 * @param root0.showBreadcrumbs - Whether to show the breadcrumb trail (default `true`).
 * @returns The content sections, or null for unknown ids.
 */
export function SidebarContent({ toolId, showBreadcrumbs = true }: SidebarContentProps) {
  const page = usePageContent();
  const copy = useContext(PageCopyContext);

  if (!page || !page.tool) return null;

  const fullPage = hasFullPageContent(page) ? page : null;

  return (
    <PrerenderedContentSlot
      key={page.id}
      id="content-section"
      routeId={page.id}
      className="mt-12 border-t border-line-subtle pt-8 text-fg-soft"
      serverContent={fullPage}
      render={(loadedPage) => (
        <SidebarContentBody page={loadedPage} copy={copy} toolId={toolId} showBreadcrumbs={showBreadcrumbs} />
      )}
      onPreservedClick={handlePreservedSidebarClick}
      onPreservedMount={mountPreservedAccordionHash}
    />
  );
}
