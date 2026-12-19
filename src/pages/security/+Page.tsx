import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight, CloudCog, CloudUpload, Cookie, ExternalLink, MonitorSmartphone, ShieldCheck } from 'lucide-react';
import { isDangerousUrl } from '@/packages/core/url';
import { SanitizedHtml } from '@/components/ui/SanitizedHtml';
import { PrivacyPromiseGrid } from '@/components/ui/PrivacyPromiseGrid';
import docsManifest from 'virtual:docs-manifest';
import { AccordionItem } from '@/components/ui/Accordion';
import { ButtonLink } from '@/components/ui/Button';
import { ScrollableRegion } from '@/components/ui/ScrollableRegion';
import { Skeleton } from '@/components/ui/Skeleton';
import { editorialLinkClasses } from '@/components/ui/styles';
import { ArticleHeading, ArticleLayout, type ArticleSection } from '@/components/ArticleLayout';
import { PageCopyContext } from '@/data/copy/PageCopyContext';
import { copy } from '@/data/copy/security';
import { CONTACT_ADDRESS } from '@/data/contact';
import { getRepositoryBlobUrl, getRepositoryDiscussionsUrl, REPOSITORY_URL } from '@/data/repository';
import { SidebarContent } from '@/components/SidebarContent';

/**
 * Typography for compiled Markdown. The project does not ship `@tailwindcss/typography`, so
 * `prose` classes would be inert; these descendant utilities style the manifest HTML
 * explicitly and keep long code, tables and URLs inside the column on narrow screens.
 */
const DOC_PROSE_CLASSES = [
  'min-w-0 max-w-none text-base leading-relaxed text-fg-soft [overflow-wrap:anywhere]',
  '[&_h3]:mt-8 [&_h3]:mb-3 [&_h3]:text-xl [&_h3]:font-bold [&_h3]:text-fg [&_h3]:scroll-mt-6',
  '[&_h4]:mt-6 [&_h4]:mb-2 [&_h4]:text-lg [&_h4]:font-semibold [&_h4]:text-fg [&_h4]:scroll-mt-6',
  '[&_h5]:mt-4 [&_h5]:mb-2 [&_h5]:font-semibold [&_h5]:text-fg',
  '[&_p]:my-3 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1',
  '[&_a]:font-medium [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2',
  '[&_strong]:font-semibold [&_strong]:text-fg',
  '[&_hr]:my-8 [&_hr]:border-line',
  '[&_code]:rounded [&_code]:bg-surface-hover [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-sm',
  '[&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-surface-sunken [&_pre]:p-4 [&_pre]:text-sm [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_table]:my-4 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:text-sm',
  '[&_th]:border-b [&_th]:border-line-strong [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border-b [&_td]:border-line-subtle [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
].join(' ');

/**
 * The published documents from `docs/`, in page order. Their HTML comes from the docs
 * manifest while the page is prerendered; `Page.test.tsx` checks that every manifest
 * document is listed here.
 */
const DOC_SECTIONS: readonly ArticleSection[] = [
  { id: 'security', label: 'Security policy' },
  { id: 'compliance', label: 'Privacy and compliance' },
];

/**
 * The compiled documents are about 8 KB gzipped. They are rendered into the prerendered
 * HTML only: the browser bundle leaves the manifest out (the condition is false in a
 * production client build) and hydrates each document from the HTML already on the page.
 */
const PRERENDER_DOCS: ReadonlyMap<string, string> | null =
  import.meta.env.SSR || import.meta.env.MODE === 'test' ? new Map(docsManifest.map((doc) => [doc.id, doc.html])) : null;

/**
 * True when the document itself was loaded at the current path, so a reload would return
 * the same HTML. It guards against a reload loop when the offline service worker serves
 * the app shell in place of this page.
 * @returns Whether this page was a full document load.
 */
function isFullLoadOfThisPage(): boolean {
  const [entry] = performance.getEntriesByType('navigation');
  return entry !== undefined && new URL(entry.name).pathname === window.location.pathname;
}

/**
 * Reads a document's HTML: from the manifest while prerendering, otherwise from the
 * prerendered element itself. After a client-side navigation there is no prerendered
 * element, so the page reloads once to fetch the static HTML.
 * @param id - Document id.
 * @returns The document HTML, or null while the page reloads or when it is unavailable.
 */
function usePrerenderedDoc(id: string): string | null {
  const [html] = useState(() => PRERENDER_DOCS?.get(id) ?? (typeof document === 'undefined' ? null : document.getElementById(`${id}-doc`)?.innerHTML ?? null));
  useEffect(() => {
    if (html === null && !isFullLoadOfThisPage()) window.location.reload();
  }, [html]);
  return html;
}

function DocSection({ id, label }: ArticleSection) {
  const html = usePrerenderedDoc(id);
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mb-10 min-w-0 scroll-mt-6">
      <ArticleHeading id={id}>
        <span id={`${id}-title`}>{label}</span>
      </ArticleHeading>
      <AccordionItem title={`Read the full ${label.toLowerCase()}`}>
        {html === null ? (
          <Skeleton shape="text" className="h-24" />
        ) : (
          <SanitizedHtml id={`${id}-doc`} html={html} className={DOC_PROSE_CLASSES} />
        )}
      </AccordionItem>
    </section>
  );
}

/** The four plain claims at the top of the page. Each one is backed by the details below. */
const SUMMARY = [
  { icon: MonitorSmartphone, title: 'Generated on your device', text: 'Your browser makes every QR code and file transfer.' },
  { icon: CloudUpload, title: 'Nothing uploaded', text: 'What you type, scan or send is not uploaded. The one exception is a Google Wallet pass you choose to send with your own keys.' },
  { icon: Cookie, title: 'No tracking cookies or trackers', text: 'No analytics, pixels, fingerprinting or third-party scripts.' },
  { icon: CloudCog, title: 'Cloudflare keeps standard request logs', text: 'Our host sees page requests (IP address, browser, page, time), never your content.' },
] as const;

/**
 * Counts the requests this page has made since it loaded, using `PerformanceObserver`.
 * The count stays in the page and is never sent anywhere.
 * @returns The total and third-party request counts, or null where unsupported.
 */
function useRequestCount(): { total: number; external: number } | null {
  const [count, setCount] = useState<{ total: number; external: number } | null>(null);
  useEffect(() => {
    if (typeof PerformanceObserver === 'undefined' || typeof performance.getEntriesByType !== 'function') return;
    let total = 0;
    let external = 0;
    const add = (entries: PerformanceEntryList) => {
      for (const entry of entries) {
        total += 1;
        if (!entry.name.startsWith(window.location.origin)) external += 1;
      }
      setCount({ total, external });
    };
    add(performance.getEntriesByType('resource'));
    const observer = new PerformanceObserver((list) => add(list.getEntries()));
    observer.observe({ type: 'resource' });
    return () => observer.disconnect();
  }, []);
  return count;
}

function RequestCounter() {
  const count = useRequestCount();
  return (
    <p className="mt-4 rounded-xl border border-line bg-surface-sunken p-4 text-sm text-fg-soft" data-testid="request-counter">
      <span className="font-semibold text-fg">Check it yourself.</span> Open your browser&apos;s developer tools, choose
      Network, then make a QR code: no request carries your content.{' '}
      {count && (
        <span aria-live="polite">
          This page has loaded {count.total} files since it opened, {count.external} of them from other sites.
        </span>
      )}
    </p>
  );
}

/** Build-time release version injected by Vite from package.json. */
const BUILD_APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const RELEASE_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const AUTOMATED_PRIVACY_CHECKS = [
  { label: 'Bundle network audit', path: 'scripts/bundle_ast_audit.js' },
  { label: 'Storage allowlist audit', path: 'scripts/storage_privacy_ast_auditor.js' },
  { label: 'Emitted asset audit', path: 'scripts/emitted_asset_audit.js' },
  { label: 'CSP hash injector', path: 'scripts/csp_hash_injector.js' },
  { label: 'Core sanitizers', path: 'src/packages/core/security.ts' },
] as const;

interface VerifiedBuildInfo {
  version: string;
  commit: string;
}

type BuildProvenanceState =
  | { status: 'loading'; version: string; commit: null }
  | { status: 'verified'; version: string; commit: string }
  | { status: 'offline'; version: string; commit: null };

function parseBuildVersion(data: unknown): VerifiedBuildInfo | null {
  if (typeof data !== 'object' || data === null) return null;
  if (!('version' in data) || !('commit' in data)) return null;
  const rawVersion = data.version;
  const rawCommit = data.commit;
  if (typeof rawVersion !== 'string' || typeof rawCommit !== 'string') return null;
  const version = rawVersion.trim();
  const commit = rawCommit.trim();
  if (!RELEASE_VERSION_PATTERN.test(version) || !COMMIT_SHA_PATTERN.test(commit)) return null;
  return { version, commit };
}

async function fetchBuildVersion(signal: AbortSignal): Promise<VerifiedBuildInfo | null> {
  const response = await fetch('/version.json', {
    method: 'GET',
    credentials: 'same-origin',
    signal,
  });
  if (!response.ok) {
    // This literal also authorizes the fetch above in scripts/bundle_ast_audit.js.
    throw new Error('security: same-origin /version.json fetch failed');
  }
  const data: unknown = await response.json();
  return parseBuildVersion(data);
}

function useBuildProvenance(): BuildProvenanceState {
  const [state, setState] = useState<BuildProvenanceState>({
    status: 'loading',
    version: BUILD_APP_VERSION,
    commit: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    void (async () => {
      try {
        const info = await fetchBuildVersion(controller.signal);
        if (!active) return;
        if (info) {
          setState({ status: 'verified', version: info.version, commit: info.commit });
        } else {
          setState({ status: 'offline', version: BUILD_APP_VERSION, commit: null });
        }
      } catch {
        if (!active || controller.signal.aborted) return;
        setState({ status: 'offline', version: BUILD_APP_VERSION, commit: null });
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  return state;
}

function SafeExternalLink({
  href,
  className,
  children,
}: {
  href: string;
  className: string;
  children: ReactNode;
}) {
  if (!isDangerousUrl(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {children}
      </a>
    );
  }
  return null;
}

function BuildProvenanceSection() {
  const provenance = useBuildProvenance();
  const sourceRef = provenance.commit ?? 'main';
  const releaseHref = `${REPOSITORY_URL}/releases/tag/v${provenance.version}`;
  const commitHref = provenance.commit ? `${REPOSITORY_URL}/commit/${provenance.commit}` : `${REPOSITORY_URL}/tree/main`;

  return (
    <section id="verify-build" aria-labelledby="verify-build-title" className="mb-10 min-w-0 scroll-mt-6">
      <ArticleHeading id="verify-build">
        <span id="verify-build-title">Verify this build</span>
      </ArticleHeading>

      <div
        className="flex flex-col gap-4 rounded-xl border border-line bg-surface-sunken p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
        data-testid="build-provenance-card"
      >
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <div>
              <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">Release</p>
              <SafeExternalLink href={releaseHref} className={editorialLinkClasses('standalone', 'text-sm font-semibold')}>
                {`v${provenance.version}`}
              </SafeExternalLink>
            </div>
            <div>
              <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">Commit</p>
              <SafeExternalLink href={commitHref} className={editorialLinkClasses('standalone', 'font-mono text-sm font-normal')}>
                {provenance.commit ? provenance.commit.slice(0, 7) : 'main'}
              </SafeExternalLink>
            </div>
          </div>
          {provenance.status === 'offline' && (
            <p className="text-xs text-fg-muted" data-testid="build-provenance-offline">
              Offline or unavailable — showing build-time release v{provenance.version}; source links point to main.
            </p>
          )}
        </div>

        <div>
          <a
            href="/version.json"
            className={editorialLinkClasses('standalone', 'gap-1.5 py-1 text-sm')}
          >
            <span>Inspect /version.json</span>
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        </div>
      </div>

      <div className="mt-6 min-w-0 space-y-3">
        <h3 id="automated-privacy-checks-title" className="text-lg font-semibold text-fg">
          Automated privacy checks
        </h3>
        <ScrollableRegion
          aria-labelledby="automated-privacy-checks-title"
          className="overflow-x-auto rounded-xl border border-line bg-surface-raised"
        >
          <table className="w-full border-collapse text-left" aria-labelledby="automated-privacy-checks-title">
            <thead>
              <tr className="border-b border-line bg-surface-sunken">
                <th scope="col" className="px-4 py-3 text-xs font-medium tracking-wide text-fg-muted uppercase">
                  Check
                </th>
                <th scope="col" className="px-4 py-3 text-xs font-medium tracking-wide text-fg-muted uppercase">
                  Source on GitHub
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {AUTOMATED_PRIVACY_CHECKS.map((check) => {
                const sourceHref = getRepositoryBlobUrl(check.path, sourceRef);
                return (
                  <tr key={check.path} className="hover:bg-surface-hover/60">
                    <td className="px-4 py-3 text-sm text-fg">{check.label}</td>
                    <td className="px-4 py-3">
                      <SafeExternalLink
                        href={sourceHref}
                        className={editorialLinkClasses('standalone', 'font-mono text-xs font-normal [overflow-wrap:anywhere]')}
                      >
                        {check.path}
                      </SafeExternalLink>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollableRegion>
      </div>
    </section>
  );
}

const DEVELOPER_DOC_LINKS = [
  {
    label: 'Self-hosting guide',
    description: '(Nginx, Caddy, air-gapped hosts, and Cloudflare)',
    href: getRepositoryBlobUrl('docs/public/SELF_HOSTING.md'),
  },
  {
    label: 'Rust and WebAssembly architecture',
    description: '(in-house browser codecs and crates)',
    href: getRepositoryBlobUrl('docs/RUST.md'),
  },
  {
    label: 'Contributing guide',
    description: '(local setup, checks, and pull requests)',
    href: getRepositoryBlobUrl('CONTRIBUTING.md'),
  },
  {
    label: 'GitHub Discussions',
    description: '(questions, ideas, and community help)',
    href: getRepositoryDiscussionsUrl(),
  },
] as const;

function SelfHostingSection() {
  return (
    <section id="self-hosting" aria-labelledby="self-hosting-title" className="mb-10 min-w-0 scroll-mt-6">
      <ArticleHeading id="self-hosting">
        <span id="self-hosting-title">Self-hosting and developer docs</span>
      </ArticleHeading>
      <p className="mb-4 text-fg-soft">
        Run QRCraftly on your own infrastructure, inspect the Rust encoder, or join the community on GitHub.
      </p>
      <ul className="list-disc space-y-2 pl-5 text-fg-soft">
        {DEVELOPER_DOC_LINKS.map((item) => (
          <li key={item.href}>
            <SafeExternalLink href={item.href} className={editorialLinkClasses('standalone', 'gap-1')}>
              <span>{item.label}</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
            </SafeExternalLink>{' '}
            <span className="text-sm text-fg-muted">{item.description}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const SECTIONS: readonly ArticleSection[] = [
  { id: 'summary', label: 'What happens to your data' },
  { id: 'verify-build', label: 'Verify this build' },
  { id: 'self-hosting', label: 'Self-hosting and developer docs' },
  ...DOC_SECTIONS,
  { id: 'report', label: 'Report a vulnerability' },
  { id: 'content-section', label: 'Questions' },
];

/**
 * Security & Privacy page: a short summary of what happens to your data, the security
 * policy and privacy documents (collapsed, but in the HTML), and how to report a problem.
 * @returns The security page.
 */
export default function Page() {

  return (
    <>
      <ArticleLayout
        pageId="security"
        title="Security & Privacy"
        lead="What happens to your data, what our host can see, and how to check it yourself."
        sections={SECTIONS}
      >
        <section id="summary" aria-labelledby="summary-title" className="mb-10 scroll-mt-6">
          <ArticleHeading id="summary">
            <span id="summary-title">What happens to your data</span>
          </ArticleHeading>
          <PrivacyPromiseGrid items={SUMMARY} columns={2} />
          <RequestCounter />
        </section>

        <BuildProvenanceSection />

        <SelfHostingSection />

        {DOC_SECTIONS.map((doc) => (
          <DocSection key={doc.id} {...doc} />
        ))}

        <section id="report" aria-labelledby="report-title" className="mb-10 scroll-mt-6">
          <ArticleHeading id="report">
            <span id="report-title">Report a vulnerability</span>
          </ArticleHeading>
          <p className="mb-4 text-fg-soft">
            Found a security problem? Email it privately to {CONTACT_ADDRESS} or open a private GitHub security advisory so it can be fixed before it is public.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <ButtonLink href="mailto:fpderuiter+qrcraftly@gmail.com" variant="primary">
              <ShieldCheck className="size-5" aria-hidden="true" />
              Report a vulnerability by email
            </ButtonLink>
            <ButtonLink
              href="https://github.com/fderuiter/QRCraftly-web/security/advisories/new"
              variant="outline"
              target="_blank"
              rel="noopener noreferrer"
            >
              Open a GitHub security advisory
              <ExternalLink className="size-4" aria-hidden="true" />
            </ButtonLink>
          </div>
        </section>

        <PageCopyContext.Provider value={copy}>
          <SidebarContent toolId="security" showBreadcrumbs={false} />
        </PageCopyContext.Provider>
      </ArticleLayout>
    </>
  );
}
