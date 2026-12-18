import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';
import { PrimaryNav } from './PrimaryNav';
import { GENERATOR_FOOTER_LINKS, PRIMARY_NAV_ITEMS, TOOLS_MENU_LINKS } from '@/data/navigation';
import { REPOSITORY_URL } from '@/data/repository';

let mockPathname = '/';
vi.mock('vike-react/usePageContext', () => ({
  usePageContext: () => ({ urlPathname: mockPathname }),
}));

afterEach(() => {
  mockPathname = '/';
});

function openMenu() {
  const button = screen.getByRole('button', { name: 'Site menu' });
  fireEvent.click(button);
  return button;
}

function menuDialog() {
  return screen.getByRole('dialog', { name: 'Menu' });
}

function openDesktopTools() {
  const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
  const trigger = within(nav).getByRole('button', { name: 'Tools' });
  fireEvent.click(trigger);
  return trigger;
}

const DIRECT_PRIMARY_ITEMS = PRIMARY_NAV_ITEMS.filter((item): item is Extract<(typeof PRIMARY_NAV_ITEMS)[number], { href: string }> => 'href' in item);

describe('PrimaryNav', () => {
  it('renders five top-level slots inline from the lg breakpoint with a Tools disclosure trigger', () => {
    render(<PrimaryNav />);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    const list = within(nav).getByRole('list');
    expect(list).toHaveClass('hidden', 'lg:flex');
    expect(list.children).toHaveLength(5);
    for (const item of DIRECT_PRIMARY_ITEMS) {
      expect(within(nav).getByRole('link', { name: new RegExp(`^${item.label}`) })).toHaveAttribute('href', item.href);
    }
    const toolsTrigger = within(nav).getByRole('button', { name: 'Tools' });
    expect(toolsTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(toolsTrigger).toHaveAttribute('aria-controls');
    expect(screen.getByRole('button', { name: 'Site menu' })).toHaveClass('lg:hidden');
  });

  it('opens the desktop Tools menu with all five utility links and honors motion-reduce', () => {
    render(<PrimaryNav />);
    const trigger = openDesktopTools();
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const menuId = trigger.getAttribute('aria-controls');
    expect(menuId).toBeTruthy();
    const menu = document.getElementById(menuId!);
    expect(menu).not.toBeNull();
    expect(menu!.className).toContain('motion-reduce:animate-none');
    for (const [label, href] of TOOLS_MENU_LINKS) {
      const link = within(menu!).getByRole('link', { name: label });
      expect(link).toHaveAttribute('href', href);
      expect(link.className).toContain('min-h-11');
    }
  });

  it('closes the desktop Tools menu on Escape and returns focus to the trigger button', () => {
    render(<PrimaryNav />);
    const trigger = openDesktopTools();
    const menu = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    const firstLink = within(menu).getByRole('link', { name: 'Scanner' });
    firstLink.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes the desktop Tools menu on outside click and returns focus to the trigger button', () => {
    render(<PrimaryNav />);
    const trigger = openDesktopTools();
    const menu = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    within(menu).getByRole('link', { name: 'Checker' }).focus();
    fireEvent.mouseDown(document.body);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('marks both the Tools trigger and active child link with aria-current="page" on tool routes', () => {
    mockPathname = '/qr-code-scanner';
    render(<PrimaryNav />);
    const trigger = openDesktopTools();
    expect(trigger).toHaveAttribute('aria-current', 'page');
    expect(trigger.className).toContain('after:scale-x-100');
    const menu = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    expect(within(menu).getByRole('link', { name: 'Scanner' })).toHaveAttribute('aria-current', 'page');
    expect(within(menu).getByRole('link', { name: 'Checker' })).not.toHaveAttribute('aria-current');
  });

  it('marks Tools (not Create QR) as current on /bulk-csv-qr-code', () => {
    mockPathname = '/bulk-csv-qr-code';
    render(<PrimaryNav />);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getByRole('link', { name: 'Create QR' })).not.toHaveAttribute('aria-current');
    const trigger = openDesktopTools();
    expect(trigger).toHaveAttribute('aria-current', 'page');
    const menu = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    expect(within(menu).getByRole('link', { name: 'Bulk CSV' })).toHaveAttribute('aria-current', 'page');
  });

  it('marks at most one aria-current="page" link in the mobile menu across overlapping routes', () => {
    const cases: readonly (readonly [route: string, expectedLinkName: string])[] = [
      ['/', 'URL QR Code'],
      ['/wifi-qr-code', 'WiFi QR Code'],
      ['/bulk-csv-qr-code', 'Bulk CSV'],
      ['/mosaic-qr-code', 'Create QR'],
    ];
    for (const [route, expectedLinkName] of cases) {
      mockPathname = route;
      const { unmount } = render(<PrimaryNav />);
      openMenu();
      const dialog = menuDialog();
      const activeLinks = within(dialog)
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'page');
      expect(activeLinks, route).toHaveLength(1);
      expect(activeLinks[0], route).toHaveAccessibleName(expectedLinkName);
      unmount();
    }
  });

  it('shows the Beta tag', () => {
    render(<PrimaryNav />);
    expect(screen.getByRole('link', { name: /^File Transfer\s*Beta$/ })).toBeInTheDocument();
  });

  it('puts direct destinations and a synchronized Tools section in the narrow-screen menu dialog', () => {
    mockPathname = '/qr-code-checker';
    render(<PrimaryNav />);
    const button = openMenu();
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    const dialog = menuDialog();
    const primary = within(dialog).getByRole('navigation', { name: 'Site menu' });
    expect(within(primary).getAllByRole('link')).toHaveLength(DIRECT_PRIMARY_ITEMS.length);
    expect(within(dialog).getByRole('link', { name: /File Transfer/ })).toHaveAttribute('href', '/file-transfer');

    const tools = within(dialog).getByRole('group', { name: 'Tools' });
    expect(within(tools).getByRole('heading', { level: 3, name: 'Tools' })).toBeInTheDocument();
    expect(within(tools).getAllByRole('link')).toHaveLength(TOOLS_MENU_LINKS.length);
    for (const [label, href] of TOOLS_MENU_LINKS) {
      expect(within(tools).getByRole('link', { name: label })).toHaveAttribute('href', href);
    }
    expect(within(tools).getByRole('link', { name: 'Checker' })).toHaveAttribute('aria-current', 'page');
    expect(within(tools).getByRole('link', { name: 'Scanner' })).not.toHaveAttribute('aria-current');
  });

  it('groups Tools, QR code types and help pages below the primary destinations in the menu', () => {
    render(<PrimaryNav />);
    openMenu();
    const dialog = menuDialog();
    expect(within(dialog).getByRole('group', { name: 'Tools' })).toBeInTheDocument();

    const types = within(dialog).getByRole('group', { name: 'QR code types' });
    expect(within(types).getByRole('heading', { level: 3, name: 'QR code types' })).toBeInTheDocument();
    expect(within(types).getByRole('link', { name: 'URL QR Code' })).toHaveAttribute('href', '/');
    expect(within(types).getByRole('link', { name: 'Contact (vCard) QR Code' })).toHaveAttribute('href', '/vcard-qr-code');
    expect(within(types).getByRole('link', { name: 'Bulk CSV QR Codes' })).toHaveAttribute('href', '/bulk-csv-qr-code');
    expect(within(types).getAllByRole('link')).toHaveLength(GENERATOR_FOOTER_LINKS.length);

    const help = within(dialog).getByRole('group', { name: 'Help' });
    expect(within(help).getByRole('heading', { level: 3, name: 'Help' })).toBeInTheDocument();
    expect(within(help).getByRole('link', { name: 'Guides' })).toHaveAttribute('href', '/guides');
    expect(within(help).getByRole('link', { name: 'No-Ads Pledge' })).toHaveAttribute('href', '/free-forever');
    const githubLink = within(help).getByRole('link', { name: 'Open Source (GitHub)' });
    expect(githubLink).toHaveAttribute('href', REPOSITORY_URL);
    expect(githubLink).toHaveAttribute('target', '_blank');
    expect(githubLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('marks the current secondary link with aria-current="page"', () => {
    mockPathname = '/guides/';
    render(<PrimaryNav />);
    openMenu();
    const help = within(menuDialog()).getByRole('group', { name: 'Help' });
    expect(within(help).getByRole('link', { name: 'Guides' })).toHaveAttribute('aria-current', 'page');
    expect(within(help).getByRole('link', { name: 'No-Ads Pledge' })).not.toHaveAttribute('aria-current');
  });

  it('closes the menu when a QR code type link is chosen', () => {
    render(<PrimaryNav />);
    const button = openMenu();
    fireEvent.click(within(menuDialog()).getByRole('link', { name: 'Text QR Code' }));
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('marks the current destination with aria-current="page"', () => {
    mockPathname = '/about';
    render(<PrimaryNav />);
    openMenu();
    const dialog = menuDialog();
    expect(within(dialog).getByRole('link', { name: 'About' })).toHaveAttribute('aria-current', 'page');
    expect(within(dialog).getByRole('link', { name: 'Arcade' })).not.toHaveAttribute('aria-current');
  });

  it('marks File Transfer as active for both sender and receiver routes', () => {
    mockPathname = '/file-transfer/receive';
    render(<PrimaryNav />);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    expect(within(nav).getByRole('link', { name: /File Transfer/ })).toHaveAttribute('aria-current', 'page');
  });

  it('treats generator and use-case preset routes as "Create QR" and animates the inline indicator only with motion allowed', () => {
    for (const route of ['/wifi-qr-code', '/mosaic-qr-code', '/menu-qr-code']) {
      mockPathname = route;
      const { unmount } = render(<PrimaryNav />);
      const inline = within(screen.getByRole('navigation', { name: 'Primary navigation' })).getByRole('link', { name: 'Create QR' });
      expect(inline, route).toHaveAttribute('aria-current', 'page');
      expect(inline.className).toContain('after:scale-x-100');
      expect(inline.className).toContain('motion-safe:after:duration-base');
      expect(inline.className).toContain('motion-reduce:after:transition-none');
      unmount();
    }
  });

  it('Escape closes the menu and restores focus to its button', () => {
    render(<PrimaryNav />);
    const button = openMenu();
    const link = within(menuDialog()).getByRole('link', { name: 'About' });
    link.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(button);
  });

  it('traps Tab focus inside the menu', () => {
    render(<PrimaryNav />);
    openMenu();
    const dialog = menuDialog();
    const focusables = within(dialog).getAllByRole('link');
    const last = focusables[focusables.length - 1];
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('closes after a link is chosen', () => {
    render(<PrimaryNav />);
    const button = openMenu();
    fireEvent.click(within(menuDialog()).getByRole('link', { name: 'Arcade' }));
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps 44px targets inline and 48px targets in the menu', () => {
    render(<PrimaryNav />);
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    within(nav).getAllByRole('link').forEach((link) => expect(link.className).toContain('min-h-11'));
    expect(within(nav).getByRole('button', { name: 'Tools' }).className).toContain('min-h-11');
    const button = openMenu();
    expect(button.className).toContain('size-11');
    within(menuDialog()).getByRole('navigation', { name: 'Site menu' }).querySelectorAll('a').forEach((link) => {
      expect(link.className).toContain('min-h-12');
    });
    within(menuDialog()).getByRole('group', { name: 'Tools' }).querySelectorAll('a').forEach((link) => {
      expect(link.className).toContain('min-h-11');
    });
    within(menuDialog()).getByRole('group', { name: 'QR code types' }).querySelectorAll('a').forEach((link) => {
      expect(link.className).toContain('min-h-11');
    });
  });

  it('has no axe violations closed, with desktop Tools open, or with mobile menu open', async () => {
    const { container } = render(<PrimaryNav />);
    expect(await axe(container)).toHaveNoViolations();
    openDesktopTools();
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.keyDown(document, { key: 'Escape' });
    openMenu();
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
