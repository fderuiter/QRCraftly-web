import { hasFullPageContent, usePageContent } from '@/data/PageContentContext';
import type { RelatedPage } from '@/data/relatedPages';
import { isDangerousUrl } from '@/packages/core/url';
import { PrerenderedContentSlot } from './ui/PrerenderedContentSlot';

function GuideLinksBody({ guides }: { guides: readonly RelatedPage[] }) {
  if (guides.length === 0) return null;
  return (
    <>
      <h2 id="page-guides-heading" className="mb-3 text-2xl font-bold text-fg">
        Guides
      </h2>
      <ul className="list-none space-y-2 text-sm">
        {guides.map((guide) => {
          if (!isDangerousUrl(guide.href)) {
            return (
              <li key={guide.id}>
                <a href={guide.href} className="inline-flex min-h-6 items-center font-semibold text-accent underline-offset-2 hover:underline">
                  {guide.name}
                </a>
              </li>
            );
          }
          return null;
        })}
      </ul>
    </>
  );
}

/**
 * Links the page's guides in the page body (#1309), so each guide is reachable from the tools it
 * belongs with and not only from the `/guides` index.
 * @param props - Component props.
 * @param props.embedded - True when rendered inside `SidebarContent`'s own `PrerenderedContentSlot`.
 * @returns The guide links, or null on pages without guides.
 */
export function GuideLinks({ embedded = false }: { embedded?: boolean }) {
  const page = usePageContent();
  if (!page) return null;

  const fullPage = hasFullPageContent(page) ? page : null;
  if (embedded) {
    const guides = fullPage?.guides;
    if (!guides || guides.length === 0) return null;
    return (
      <section className="mb-10" aria-labelledby="page-guides-heading">
        <GuideLinksBody guides={guides} />
      </section>
    );
  }

  if (fullPage ? !fullPage.guides || fullPage.guides.length === 0 : !page.hasGuides) {
    return null;
  }

  return (
    <PrerenderedContentSlot
      key={page.id}
      as="section"
      id="page-guides-slot"
      routeId={page.id}
      className="mb-10"
      ariaLabelledBy="page-guides-heading"
      serverContent={fullPage}
      render={(loadedPage) => <GuideLinksBody guides={loadedPage.guides ?? []} />}
    />
  );
}
