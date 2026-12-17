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

import { SectionHeading } from './ui/SectionHeading';
import type { ReactNode } from 'react';
import { QrCode } from 'lucide-react';
import { isDangerousUrl } from '@/packages/core/url';
import { PrimaryNav } from './ui/PrimaryNav';
import { InstallAppButton } from './InstallAppButton';
import { ButtonLink } from './ui/Button';
import { ThemeToggle } from './ui/ThemeToggle';
import { Tooltip } from './ui/Tooltip';
import { PLEDGE_TAGLINE } from '@/data/pledgeTagline';
import { GENERATOR_FOOTER_LINKS, HELP_LINKS, TOOL_LINKS, USE_CASE_LINKS } from '@/data/navigation';
import { REPOSITORY_URL } from '@/data/repository';

const FOOTER_LINK_CLASSES = 'inline-flex min-h-6 items-center transition-colors hover:text-accent';

const COMPANY_LINKS = [
  ['About', '/about'],
  ...HELP_LINKS,
  ['Security Policy', '/security#security'],
  ['Privacy Architecture', '/security#compliance'],
  ['Third-Party Licenses', '/acknowledgements'],
  ['Open Source (GitHub)', REPOSITORY_URL],
  ['Support', '/support'],
] as const;

/**
 * Monochrome GitHub Octocat mark for the subtle header source link.
 * @returns The SVG icon.
 */
function GitHubIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="size-5">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}

/**
 * A footer link list, skipping any destination that is not a safe URL.
 * @param root0 - Component properties.
 * @param root0.links - Label and destination pairs.
 * @param root0.className - Classes for the list.
 * @returns The list.
 */
function FooterLinks({ links, className }: { links: readonly (readonly [string, string])[]; className: string }) {
  return (
    <ul className={className}>
      {links.map(([label, href]) => {
        if (!isDangerousUrl(href)) {
          const isExternal = /^https?:\/\//i.test(href);
          return (
            <li key={href}>
              <a
                href={href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                className={FOOTER_LINK_CLASSES}
              >
                {label}
              </a>
            </li>
          );
        }
        return null;
      })}
    </ul>
  );
}

/**
 * The one header every route shares: home link, primary navigation, source link and theme toggle.
 * @returns The app header.
 */
export function AppHeader() {
  return (
    <header className="border-b border-line bg-surface transition-colors duration-300" data-testid="app-header">
      <div className="flex items-center justify-between gap-2 px-4 py-2 sm:px-6">
        <a
          href="/"
          aria-label="QRCraftly Home"
          className="flex min-h-11 min-w-0 items-center gap-2 text-accent transition-opacity hover:opacity-80"
        >
          <QrCode className="size-7 shrink-0" aria-hidden="true" />
          <span className="text-xl font-bold tracking-tight text-fg">QRCraftly</span>
        </a>
        <div className="flex shrink-0 items-center gap-1">
          <PrimaryNav />
          {!isDangerousUrl(REPOSITORY_URL) && (
            <Tooltip content="View QRCraftly source on GitHub" side="bottom">
              <ButtonLink
                href={REPOSITORY_URL}
                target="_blank"
                rel="noopener noreferrer"
                variant="icon"
                iconOnly
                size="lg"
                shape="round"
                aria-label="View QRCraftly source on GitHub"
              >
                <GitHubIcon />
              </ButtonLink>
            </Tooltip>
          )}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

/**
 * The one footer every route shares: generators, tools, company links and the pledge tagline.
 * @returns The app footer.
 */
export function AppFooter() {
  return (
    <footer className="border-t border-line bg-surface transition-colors duration-300" data-testid="app-footer">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1fr_2fr_1fr_1fr]">
        <div>
          <a href="/" className="inline-flex items-center gap-2 font-bold text-fg">
            <QrCode className="size-5 text-accent" aria-hidden="true" />
            QRCraftly
          </a>
          <p className="mt-3 max-w-sm text-sm text-fg-muted">Private, browser-based tools for creating and sharing QR codes.</p>
          <InstallAppButton />
        </div>
        <nav aria-label="QR generators">
          <SectionHeading eyebrow="Generators" tone="strong" className="mb-3" />
          <FooterLinks links={GENERATOR_FOOTER_LINKS} className="grid grid-cols-2 gap-x-5 gap-y-2 text-sm text-fg-muted" />
        </nav>
        <div>
          <nav aria-label="Tools">
            <SectionHeading eyebrow="Tools" tone="strong" className="mb-3" />
            <FooterLinks links={TOOL_LINKS} className="space-y-2 text-sm text-fg-muted" />
          </nav>
          <nav aria-label="Popular uses" className="mt-6">
            <SectionHeading eyebrow="Popular uses" tone="strong" className="mb-3" />
            <FooterLinks links={USE_CASE_LINKS} className="space-y-2 text-sm text-fg-muted" />
          </nav>
        </div>
        <nav aria-label="Company">
          <SectionHeading eyebrow="Company" tone="strong" className="mb-3" />
          <FooterLinks links={COMPANY_LINKS} className="space-y-2 text-sm text-fg-muted" />
          <ul className="mt-2 text-sm text-fg-muted">
            <li>
              <a href="mailto:fpderuiter+qrcraftly@gmail.com" className={FOOTER_LINK_CLASSES}>
                Contact
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <p className="mx-auto max-w-7xl border-t border-line-subtle px-4 py-5 text-xs text-fg-muted sm:px-6">
        <a href="/free-forever" className="font-medium text-fg-muted hover:text-accent">
          {PLEDGE_TAGLINE}
        </a>{' '}
        &copy; {new Date().getFullYear()} Fred de Ruiter.
      </p>
    </footer>
  );
}

/**
 * The single app shell used by every route (applied once in `LayoutDefault`): skip link,
 * header, main landmark and footer on one page background.
 * @param root0 - Component properties.
 * @param root0.children - Page content.
 * @param root0.hydrated - Whether the client has hydrated (exposed as `data-hydrated` on main).
 * @returns The page inside the app shell.
 */
export function AppShell({ children, hydrated = false }: { children: ReactNode; hydrated?: boolean }) {
  return (
    <div className="flex min-h-screen w-full flex-col bg-page font-sans text-fg-soft antialiased" data-testid="app-shell">
      <a
        href="#main-content"
        className="sr-only transition-all focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:border-2 focus:border-accent focus:bg-surface-raised focus:px-4 focus:py-2 focus:text-accent focus:shadow-lg focus:outline-none"
      >
        Skip to main content
      </a>
      <AppHeader />
      <main id="main-content" tabIndex={-1} className="flex flex-1 flex-col focus:outline-none" data-hydrated={hydrated}>
        {children}
      </main>
      <AppFooter />
    </div>
  );
}
