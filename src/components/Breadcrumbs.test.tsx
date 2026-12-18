import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Breadcrumbs } from './Breadcrumbs';
import { compileBreadcrumbSchema } from '@/utils/metadataEngine';

describe('Breadcrumbs', () => {
  it('renders nothing on the home page', () => {
    const { container } = render(<Breadcrumbs pageId="index" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('links Home and marks the current page with 24px minimum link targets', () => {
    render(<Breadcrumbs pageId="wifi-qr-code" />);
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeInTheDocument();
    const homeLink = screen.getByRole('link', { name: 'Home' });
    expect(homeLink).toHaveAttribute('href', '/');
    expect(homeLink).toHaveClass('inline-flex', 'min-h-6');
    expect(screen.getByText('WiFi QR Code')).toHaveAttribute('aria-current', 'page');
  });

  it('links each parent of a nested route with 24px minimum link targets', () => {
    render(<Breadcrumbs pageId="file-transfer/receive" />);
    const parentLink = screen.getByRole('link', { name: 'File Transfer' });
    expect(parentLink).toHaveAttribute('href', '/file-transfer');
    expect(parentLink).toHaveClass('inline-flex', 'min-h-6');
    expect(screen.getByText('Receive')).toHaveAttribute('aria-current', 'page');
  });

  it('shows the same trail as the BreadcrumbList data for each content page', () => {
    const pageIds = ['about', 'free-forever', 'support', 'acknowledgements', 'guides', 'guides/why-qr-codes-stop-working'];
    for (const pageId of pageIds) {
      const { unmount } = render(<Breadcrumbs pageId={pageId} />);
      const shown = screen.getAllByRole('listitem').map((item) => item.textContent?.replace(/^\/\s*/, '').trim());
      const schema = compileBreadcrumbSchema(`/${pageId}`);
      const expected = schema.itemListElement.map((item: { name: string }) => item.name);
      expect(shown).toEqual(expected);
      unmount();
    }
  });
});
