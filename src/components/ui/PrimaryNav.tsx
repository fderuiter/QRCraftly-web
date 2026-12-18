/*
    QRCraftly
    Copyright (C) 2025 fderuiter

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

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Menu as MenuIcon } from 'lucide-react';
import { usePageContext } from 'vike-react/usePageContext';
import { Button } from './Button';
import { Modal } from './Modal';
import { Badge } from './Badge';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { isDangerousUrl } from '@/packages/core/url';
import {
  GENERATOR_FOOTER_LINKS,
  HELP_LINKS,
  PRIMARY_NAV_ITEMS,
  TOOLS_MENU_LINKS,
  type PrimaryNavItem,
  getCurrentPrimaryNavId,
  normalizePathname,
} from '@/data/navigation';
import { REPOSITORY_URL } from '@/data/repository';

const MOBILE_HELP_LINKS: readonly (readonly [label: string, href: string])[] = [
  ...HELP_LINKS,
  ['Open Source (GitHub)', REPOSITORY_URL],
];

/**
 * Returns the current pathname from Vike's page context, falling back to the browser
 * location (for components rendered outside Vike, such as isolated tests).
 * @returns The current pathname.
 */
function useCurrentPathname(): string {
  const pageContext: { urlPathname?: string } | undefined = usePageContext();
  if (pageContext?.urlPathname) return pageContext.urlPathname;
  return typeof window !== 'undefined' ? window.location.pathname : '/';
}

const LINK_BASE_CLASSES =
  'relative flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold whitespace-nowrap transition-colors hover:bg-surface-hover hover:text-accent';

/* Inline links get an underline that grows in from the centre (motion-safe) on the current page. */
const INLINE_INDICATOR_CLASSES =
  'after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:origin-center after:rounded-full after:bg-accent after:transition-transform motion-safe:after:duration-base motion-reduce:after:transition-none';

const LINK_IDLE_CLASSES = 'text-fg-muted after:scale-x-0';
const LINK_CURRENT_CLASSES = 'text-accent-strong after:scale-x-100';

type PrimaryNavLinkItem = Extract<PrimaryNavItem, { href: string }>;
type PrimaryNavGroupItem = Extract<PrimaryNavItem, { children: readonly (readonly [string, string])[] }>;

/**
 * One navigation link, marked with `aria-current="page"` when it owns the current route.
 * @param root0 - Component properties.
 * @param root0.item - The destination.
 * @param root0.isCurrent - Whether it is the current page.
 * @param root0.inline - Whether it sits in the inline desktop bar (animated indicator) or the menu.
 * @param root0.onNavigate - Called when the link is activated.
 * @returns The list item, or nothing when the destination is not a safe URL.
 */
function NavLink({
  item,
  isCurrent,
  inline = false,
  onNavigate,
}: {
  item: PrimaryNavLinkItem;
  isCurrent: boolean;
  inline?: boolean;
  onNavigate?: () => void;
}) {
  const { href } = item;
  if (!isDangerousUrl(href)) {
    const stateClasses = isCurrent ? LINK_CURRENT_CLASSES : LINK_IDLE_CLASSES;
    const menuCurrent = !inline && isCurrent ? 'bg-accent-soft' : '';
    return (
      <li>
        <a
          href={href}
          aria-current={isCurrent ? 'page' : undefined}
          onClick={onNavigate}
          className={`${LINK_BASE_CLASSES} ${inline ? INLINE_INDICATOR_CLASSES : 'min-h-12'} ${stateClasses} ${menuCurrent}`.trim()}
        >
          <span>{item.label}</span>
          {item.tag && <Badge tone="beta">{item.tag}</Badge>}
        </a>
      </li>
    );
  }
  return null;
}

/**
 * Keyboard-accessible desktop disclosure menu for grouped utility routes (Tools).
 * Uses native React state and `usePopoverDismiss` for Escape, outside-click, and focus-out
 * dismissal with focus return to the trigger button.
 * @param root0 - Component properties.
 * @param root0.item - The grouped primary navigation item.
 * @param root0.isCurrent - Whether a route owned by this group is active.
 * @param root0.pathname - The current pathname for marking the active child link.
 * @returns The list item containing the trigger button and disclosure panel.
 */
function ToolsMenu({
  item,
  isCurrent,
  pathname,
}: {
  item: PrimaryNavGroupItem;
  isCurrent: boolean;
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const containerRef = useRef<HTMLLIElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const current = normalizePathname(pathname);

  usePopoverDismiss({
    open,
    containerRef,
    triggerRef,
    onClose: close,
    restoreFocusOnOutsideClick: true,
  });

  const stateClasses = isCurrent ? LINK_CURRENT_CLASSES : LINK_IDLE_CLASSES;

  return (
    <li ref={containerRef} className="relative">
      <Button
        ref={triggerRef}
        variant="ghost"
        size="none"
        aria-expanded={open}
        aria-controls={menuId}
        aria-current={isCurrent ? 'page' : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={`${LINK_BASE_CLASSES} ${INLINE_INDICATOR_CLASSES} ${stateClasses}`}
      >
        <span>{item.label}</span>
        <ChevronDown
          className={`size-4 transition-transform motion-safe:duration-(--duration-base) motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </Button>
      {open && (
        <ul
          id={menuId}
          className="absolute top-full left-0 z-40 mt-1.5 min-w-48 rounded-xl border border-line bg-surface-raised p-1.5 shadow-overlay motion-safe:animate-rise-in motion-reduce:animate-none"
        >
          {item.children.map(([label, href]) => {
            if (!isDangerousUrl(href)) {
              const isChildCurrent = normalizePathname(href) === current;
              return (
                <li key={href}>
                  <a
                    href={href}
                    aria-current={isChildCurrent ? 'page' : undefined}
                    onClick={close}
                    className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors hover:bg-surface-hover hover:text-accent ${isChildCurrent ? 'bg-accent-soft font-semibold text-accent-strong' : 'text-fg-soft'}`}
                  >
                    {label}
                  </a>
                </li>
              );
            }
            return null;
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * A labelled group of secondary links in the site menu (Tools, QR code types, Help). The current
 * page is marked with `aria-current="page"` only when this section owns the most-specific match.
 * @param root0 - Component properties.
 * @param root0.title - Group heading, also the group's accessible name.
 * @param root0.links - Label and destination pairs.
 * @param root0.pathname - The current pathname.
 * @param root0.markCurrent - Whether this section should mark a matching link as current.
 * @param root0.onNavigate - Called when a link is activated.
 * @returns The labelled navigation group.
 */
function MenuSection({
  title,
  links,
  pathname,
  markCurrent = true,
  onNavigate,
}: {
  title: string;
  links: readonly (readonly [label: string, href: string])[];
  pathname: string;
  markCurrent?: boolean;
  onNavigate: () => void;
}) {
  const headingId = useId();
  const current = normalizePathname(pathname);
  return (
    <div role="group" aria-labelledby={headingId} className="border-t border-line-subtle pt-4">
      <h3 id={headingId} className="mb-1 px-3 text-xs font-semibold tracking-wider text-fg-muted uppercase">
        {title}
      </h3>
      <ul>
        {links.map(([label, href]) => {
          if (!isDangerousUrl(href)) {
            const isExternal = /^https?:\/\//i.test(href);
            const isCurrent = markCurrent && !isExternal && normalizePathname(href) === current;
            return (
              <li key={href}>
                <a
                  href={href}
                  aria-current={isCurrent ? 'page' : undefined}
                  target={isExternal ? '_blank' : undefined}
                  rel={isExternal ? 'noopener noreferrer' : undefined}
                  onClick={onNavigate}
                  className={`flex min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors hover:bg-surface-hover hover:text-accent ${isCurrent ? 'bg-accent-soft text-accent-strong' : 'text-fg-muted'}`}
                >
                  {label}
                </a>
              </li>
            );
          }
          return null;
        })}
      </ul>
    </div>
  );
}

/**
 * Site-wide primary navigation built from the shared `PRIMARY_NAV_ITEMS` data model and
 * rendered once, in the app shell header. From the `lg` breakpoint every top-level slot is
 * rendered inline (with Tools as a keyboard-accessible disclosure menu); below it a menu
 * button opens a dialog listing the direct destinations and synchronized Tools, QR code
 * types and Help sections, trapping focus, closing with Escape or a backdrop press and
 * returning focus to the button. Targets are at least 44px (48px for primary mobile links).
 * @returns The primary navigation landmark.
 */
export function PrimaryNav() {
  const pathname = useCurrentPathname();
  const currentId = getCurrentPrimaryNavId(pathname);
  const currentPath = normalizePathname(pathname);
  const hasToolsMatch = TOOLS_MENU_LINKS.some(([, href]) => normalizePathname(href) === currentPath);
  const hasTypeMatch =
    !hasToolsMatch && GENERATOR_FOOTER_LINKS.some(([, href]) => normalizePathname(href) === currentPath);
  const hasHelpMatch =
    !hasToolsMatch &&
    !hasTypeMatch &&
    MOBILE_HELP_LINKS.some(([, href]) => !/^https?:\/\//i.test(href) && normalizePathname(href) === currentPath);
  const showPrimaryCurrent = !hasToolsMatch && !hasTypeMatch && !hasHelpMatch;
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Return focus to the menu button whenever the dialog closes (Safari never focuses a clicked button).
  useEffect(() => {
    if (wasOpen.current && !open) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <nav aria-label="Primary navigation" className="flex items-center">
      <ul className="hidden items-center gap-0.5 lg:flex">
        {PRIMARY_NAV_ITEMS.map((item) =>
          'children' in item ? (
            <ToolsMenu key={item.id} item={item} isCurrent={item.id === currentId} pathname={pathname} />
          ) : (
            <NavLink key={item.id} item={item} isCurrent={item.id === currentId} inline />
          ),
        )}
      </ul>
      <Button
        ref={buttonRef}
        variant="icon"
        iconOnly
        size="lg"
        shape="round"
        className="lg:hidden"
        aria-label="Site menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <MenuIcon className="size-5" aria-hidden="true" />
      </Button>
      <Modal isOpen={open} onClose={close} title="Menu" dismissOnBackdropClick>
        <nav aria-label="Site menu">
          <ul className="space-y-1">
            {PRIMARY_NAV_ITEMS.map((item) =>
              'href' in item ? (
                <NavLink
                  key={item.id}
                  item={item}
                  isCurrent={showPrimaryCurrent && item.id === currentId}
                  onNavigate={close}
                />
              ) : null,
            )}
          </ul>
        </nav>
        <div className="mt-4 space-y-4">
          <MenuSection
            title="Tools"
            links={TOOLS_MENU_LINKS}
            pathname={pathname}
            markCurrent={hasToolsMatch}
            onNavigate={close}
          />
          <MenuSection
            title="QR code types"
            links={GENERATOR_FOOTER_LINKS}
            pathname={pathname}
            markCurrent={hasTypeMatch}
            onNavigate={close}
          />
          <MenuSection
            title="Help"
            links={MOBILE_HELP_LINKS}
            pathname={pathname}
            markCurrent={hasHelpMatch}
            onNavigate={close}
          />
        </div>
      </Modal>
    </nav>
  );
}
