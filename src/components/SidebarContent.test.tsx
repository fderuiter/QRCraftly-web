import { statSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SidebarContent, getAboutHeading } from './SidebarContent';
import { SchemaType, contentRegistry, type ToolContent } from '@/data/contentRegistry';
import { getRepositoryTreeUrl } from '@/data/repository';
import { getGuideFaqs } from '@/data/guideFaqs';
import { typeGuides } from '@/data/typeGuides';
import { PageCopyContext } from '@/data/copy/PageCopyContext';
import { pageCopy } from '../../tests/utils/pageCopy';
import { pathOf, withPageContent } from '../../tests/utils/pageContent';

const renderSidebar = (toolId: string) =>
  render(
    withPageContent(
      pathOf(toolId),
      <PageCopyContext.Provider value={pageCopy(toolId)}>
        <SidebarContent toolId={toolId} />
      </PageCopyContext.Provider>,
    )
  );

describe('getAboutHeading', () => {
  it('does not prefix names that already begin with "About"', () => {
    expect(getAboutHeading('About QRCraftly')).toBe('About QRCraftly');
    expect(getAboutHeading('about us')).toBe('about us');
  });

  it('prefixes other names', () => {
    expect(getAboutHeading('WiFi QR Code')).toBe('About WiFi QR Code');
    expect(getAboutHeading('Aboutique')).toBe('About Aboutique');
  });
});

describe('SidebarContent', () => {
  it('never renders an "About About" heading for a registry entry named "About ..."', () => {
    renderSidebar('about');
    expect(screen.queryByRole('heading', { name: /About About/i })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'About QRCraftly' })).toBeInTheDocument();
  });

  it('keeps the "About" prefix for tool entries', () => {
    renderSidebar('wifi-qr-code');
    expect(screen.getByRole('heading', { level: 2, name: /^About WiFi/ })).toBeInTheDocument();
  });
});

describe('SidebarContent FAQs and intro', () => {
  const generatorIds = [
    'index', 'wifi-qr-code', 'vcard-qr-code', 'email-qr-code', 'sms-qr-code', 'phone-qr-code',
    'event-qr-code', 'location-qr-code', 'meeting-qr-code', 'payment-qr-code', 'social-qr-code', 'text-qr-code',
    'bulk-csv-qr-code',
  ];

  it.each(generatorIds)('renders its own FAQ answers as text for %s, even while collapsed', (toolId) => {
    const faqs = pageCopy(toolId).faqs ?? [];
    expect(faqs.length).toBeGreaterThanOrEqual(1);
    const { container } = renderSidebar(toolId);
    // Answers must be in the rendered HTML so crawlers that do not run JS can read them.
    for (const faq of faqs) {
      expect(container.textContent).toContain(faq.answer);
    }
  });

  it('gives each generator page questions of its own', () => {
    const indexQuestions = new Set((pageCopy('index').faqs ?? []).map((f) => f.question));
    for (const toolId of generatorIds.filter((id) => id !== 'index')) {
      const own = (pageCopy(toolId).faqs ?? []).filter((f) => !indexQuestions.has(f.question));
      expect(own.length, toolId).toBeGreaterThanOrEqual(1);
    }
  });

  it('shows the homepage intro with a link to the pledge and source attribution', () => {
    renderSidebar('index');
    expect(screen.getByText(contentRegistry['index'].intro ?? '')).toBeInTheDocument();
    const pledge = screen.getByRole('link', { name: 'Read the no-ads pledge' });
    expect(pledge).toHaveAttribute('href', '/free-forever');
    // Standalone links get a 24px minimum target (WCAG 2.2 SC 2.5.8).
    expect(pledge).toHaveClass('min-h-6', 'inline-flex');

    const sourceLink = screen.getByRole('link', { name: 'View source on GitHub' });
    expect(sourceLink).toHaveAttribute('href', getRepositoryTreeUrl('crates/qr-encode'));
    expect(sourceLink).toHaveAttribute('target', '_blank');
    expect(sourceLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(sourceLink).toHaveClass('min-h-6', 'inline-flex');
  });

  const isSoftwareApplication = (schemaType: ToolContent['schemaType']): boolean =>
    Array.isArray(schemaType)
      ? schemaType.includes(SchemaType.SoftwareApplication)
      : schemaType === SchemaType.SoftwareApplication;

  const attributedToolEntries = Object.values(contentRegistry).filter(
    (entry) => isSoftwareApplication(entry.schemaType) && entry.id !== 'file-transfer',
  );

  it('requires sourceAttribution with a valid repository directory on every SoftwareApplication route except file-transfer', () => {
    expect(attributedToolEntries.length).toBeGreaterThanOrEqual(26);
    for (const entry of attributedToolEntries) {
      expect(entry.sourceAttribution, `${entry.id} missing sourceAttribution`).toBeDefined();
      const label = entry.sourceAttribution?.label?.trim() ?? '';
      const subpath = entry.sourceAttribution?.subpath?.trim() ?? '';
      expect(label.length, `${entry.id} empty sourceAttribution.label`).toBeGreaterThan(0);
      expect(subpath.length, `${entry.id} empty sourceAttribution.subpath`).toBeGreaterThan(0);
      const repoDir = path.join(import.meta.dirname, '..', '..', ...subpath.split('/'));
      expect(statSync(repoDir).isDirectory(), `${entry.id} subpath ${subpath} is not a directory`).toBe(true);
    }

    for (const unattributedId of ['about', 'free-forever', 'security', 'file-transfer']) {
      expect(contentRegistry[unattributedId].sourceAttribution, `${unattributedId} should not define sourceAttribution`).toBeUndefined();
    }
  });

  it.each(attributedToolEntries.map((entry) => entry.id))(
    'renders registry source attribution for %s',
    (toolId) => {
      const attribution = contentRegistry[toolId].sourceAttribution;
      expect(attribution).toBeDefined();
      renderSidebar(toolId);
      const link = screen.getByRole('link', { name: attribution?.label ?? '' });
      expect(link).toHaveAttribute('href', getRepositoryTreeUrl(attribution?.subpath));
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link).toHaveClass('min-h-6', 'inline-flex');
    },
  );
});

describe('SidebarContent internal linking (#1031)', () => {
  it('shows breadcrumbs, an example picture with alt text and related generator pages', () => {
    renderSidebar('wifi-qr-code');
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument();
    const example = screen.getByRole('img', { name: /Example of a QR code made with the WiFi QR Code Generator/ });
    expect(example).toHaveAttribute('src', '/examples/wifi-qr-code.svg');
    const related = screen.getByRole('heading', { level: 2, name: 'More QR code types' }).parentElement as HTMLElement;
    expect(related.querySelectorAll('a')).toHaveLength(4);
  });

  it('leaves the example and related list off pages that are not generators', () => {
    renderSidebar('security');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'More QR code types' })).not.toBeInTheDocument();
  });

  it('suppresses breadcrumbs when showBreadcrumbs is false', () => {
    render(
      withPageContent(
        pathOf('security'),
        <PageCopyContext.Provider value={pageCopy('security')}>
          <SidebarContent toolId="security" showBreadcrumbs={false} />
        </PageCopyContext.Provider>,
      )
    );
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
  });
});

describe('Generator page template (#1029)', () => {
  const allGeneratorTypes = [
    'index', 'bulk-csv-qr-code', 'wifi-qr-code', 'vcard-qr-code', 'email-qr-code', 'sms-qr-code',
    'phone-qr-code', 'event-qr-code', 'location-qr-code', 'meeting-qr-code', 'payment-qr-code',
    'social-qr-code', 'text-qr-code',
  ];
  const typePages = [
    'wifi-qr-code', 'vcard-qr-code', 'email-qr-code', 'sms-qr-code', 'phone-qr-code', 'event-qr-code',
    'location-qr-code', 'meeting-qr-code', 'payment-qr-code', 'social-qr-code', 'text-qr-code',
  ];
  const words = (text: string) => text.trim().split(/\s+/).length;

  it.each(allGeneratorTypes)('%s keeps its background reading short and inside the FAQ (#1354)', (toolId) => {
    const { container } = renderSidebar(toolId);
    const total = words(container.textContent ?? '');
    expect(total).toBeGreaterThanOrEqual(250);
    expect(total).toBeLessThanOrEqual(650);
    for (const name of ['Frequently Asked Questions', 'More QR code types']) {
      expect(screen.getByRole('heading', { level: 2, name })).toBeInTheDocument();
    }
    // No long-form sections between the how-to and the FAQ any more.
    expect(screen.queryByRole('heading', { level: 2, name: /What happens when someone scans it|Use cases|Privacy/ })).not.toBeInTheDocument();
    for (const faq of getGuideFaqs(typeGuides[toolId])) {
      expect(screen.getByRole('heading', { level: 3, name: faq.question })).toBeInTheDocument();
      for (const text of [...faq.paragraphs, ...(faq.items ?? [])]) expect(container.textContent).toContain(text);
    }
  });

  it.each(allGeneratorTypes)('%s has an intro between 10 and 40 words and non-empty guide sections', (toolId) => {
    const guide = typeGuides[toolId];
    expect(words(guide.intro)).toBeGreaterThanOrEqual(10);
    expect(words(guide.intro)).toBeLessThanOrEqual(40);
    expect(guide.scanned.length).toBeGreaterThan(0);
    expect(guide.useCases.length).toBeGreaterThan(0);
    expect(guide.printing.length).toBeGreaterThan(0);
    expect(guide.checks.length).toBeGreaterThan(0);
    expect(guide.privacy.trim().length).toBeGreaterThan(0);
  });

  it.each(typePages)('%s has a short intro, a template title and a description of at most 155 characters', (toolId) => {
    const entry = contentRegistry[toolId];
    expect(words(typeGuides[toolId].intro)).toBeGreaterThanOrEqual(10);
    expect(words(typeGuides[toolId].intro)).toBeLessThanOrEqual(40);
    expect(entry.seoTitle).toMatch(/^Free .+ QR Code Generator(, Never Expires)? \| QRCraftly$/);
    expect(entry.seoTitle?.length ?? 0).toBeLessThanOrEqual(60);
    expect(entry.description.length).toBeLessThanOrEqual(155);
  });

  it('puts the related links after the FAQ', () => {
    renderSidebar('wifi-qr-code');
    const faq = screen.getByRole('heading', { name: 'Frequently Asked Questions' });
    const related = screen.getByRole('heading', { name: 'More QR code types' });
    expect(faq.compareDocumentPosition(related) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('preserves prerendered sidebar HTML on initial hydration and toggles FAQ accordions via delegation', async () => {
    const { renderToString } = await import('react-dom/server');
    const { fireEvent } = await import('@testing-library/react');
    const { PageContentContext } = await import('@/data/PageContentContext');
    const { buildPageContent, toClientPageContent } = await import('@/data/pageProseBuilder');

    const fullPage = buildPageContent({ urlPathname: '/wifi-qr-code' });
    const clientPage = toClientPageContent(fullPage);

    const ssrHtml = renderToString(
      <PageContentContext.Provider value={fullPage}>
        <PageCopyContext.Provider value={pageCopy('wifi-qr-code')}>
          <SidebarContent toolId="wifi-qr-code" />
        </PageCopyContext.Provider>
      </PageContentContext.Provider>,
    );

    const container = document.createElement('div');
    container.innerHTML = ssrHtml;
    document.body.appendChild(container);

    const { unmount } = render(
      <PageContentContext.Provider value={clientPage}>
        <SidebarContent toolId="wifi-qr-code" />
      </PageContentContext.Provider>,
      { container, hydrate: true },
    );

    const faqButton = container.querySelector<HTMLButtonElement>('button[aria-controls][aria-expanded]');
    expect(faqButton).not.toBeNull();
    const panelId = faqButton!.getAttribute('aria-controls')!;
    const panel = document.getElementById(panelId)!;

    expect(faqButton!.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);

    fireEvent.click(faqButton!);
    expect(faqButton!.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);

    fireEvent.click(faqButton!);
    expect(faqButton!.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);

    unmount();
    container.remove();
  });
});
