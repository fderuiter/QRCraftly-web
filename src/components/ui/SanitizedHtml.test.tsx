// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from '../../../tests/utils/axe';

type Rules = { createScriptURL(input: string): string; createHTML(input: string): string };

const TRUSTED_HTML_BRAND = Symbol('TrustedHTML');

interface FakeTrustedHtml {
  readonly [TRUSTED_HTML_BRAND]: true;
  readonly policy: string;
  toString(): string;
}

function isFakeTrustedHtml(value: unknown): value is FakeTrustedHtml {
  return typeof value === 'object' && value !== null && TRUSTED_HTML_BRAND in value;
}

/**
 * Installs a Trusted Types factory stub that returns branded TrustedHTML objects and
 * records every policy created and HTML string wrapped.
 */
function installStrictTrustedTypes() {
  const policies: string[] = [];
  const wrapped: string[] = [];

  vi.stubGlobal('trustedTypes', {
    createPolicy: (name: string, rules: Rules) => {
      policies.push(name);
      return {
        createScriptURL: (input: string) => rules.createScriptURL(input),
        createHTML: (input: string) => {
          wrapped.push(input);
          const output = rules.createHTML(input);
          return {
            [TRUSTED_HTML_BRAND]: true as const,
            policy: name,
            toString: () => output,
          };
        },
      };
    },
  });

  return { policies, wrapped };
}

/**
 * Enforces Trusted Types on `Element.prototype.innerHTML` in jsdom so assigning a raw
 * string throws a TypeError just like `require-trusted-types-for 'script'` in Chromium.
 */
function enforceInnerHtmlTrustedTypes(): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (!descriptor?.set) {
    throw new Error('Element.prototype.innerHTML setter is unavailable in jsdom');
  }
  const originalSet = descriptor.set;

  Object.defineProperty(Element.prototype, 'innerHTML', {
    ...descriptor,
    set(value: unknown) {
      if (value !== '' && !isFakeTrustedHtml(value)) {
        throw new TypeError("Failed to set the 'innerHTML' property on 'Element': This document requires 'TrustedHTML' assignment.");
      }
      originalSet.call(this, String(value));
    },
  });

  return () => {
    Object.defineProperty(Element.prototype, 'innerHTML', descriptor);
  };
}

async function loadSanitizedHtml() {
  vi.resetModules();
  return import('./SanitizedHtml');
}

describe('SanitizedHtml', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('wraps markup through the qrcraftly policy and renders without violation on initial mount and client remount', async () => {
    const { policies, wrapped } = installStrictTrustedTypes();
    const restoreInnerHtml = enforceInnerHtmlTrustedTypes();
    try {
      const { SanitizedHtml } = await loadSanitizedHtml();
      const firstMarkup = '<h3>Security Policy</h3><p>Client-side only.</p>';
      const updatedMarkup = '<h3>Security Policy</h3><p>Updated after HMR remount.</p>';

      const firstRender = render(
        <SanitizedHtml id="security-doc" as="article" className="doc-prose" html={firstMarkup} />,
      );
      expect(screen.getByRole('heading', { level: 3, name: 'Security Policy' })).toBeInTheDocument();
      expect(screen.getByText('Client-side only.')).toBeInTheDocument();
      expect(firstRender.container.querySelector('article#security-doc')).toHaveClass('doc-prose');

      // Simulate client unmount + remount (e.g., HMR, hydration recovery, or tab toggle).
      firstRender.unmount();

      const secondRender = render(<SanitizedHtml id="security-doc" html={updatedMarkup} />);
      expect(screen.getByText('Updated after HMR remount.')).toBeInTheDocument();
      expect(policies).toEqual(['qrcraftly']);
      expect(wrapped).toEqual([firstMarkup, updatedMarkup]);
      secondRender.unmount();
    } finally {
      restoreInnerHtml();
    }
  });

  it('falls back to rendering the raw HTML string when globalThis.trustedTypes is undefined', async () => {
    vi.stubGlobal('trustedTypes', undefined);
    const { SanitizedHtml } = await loadSanitizedHtml();
    const { container } = render(<SanitizedHtml html="<p>Fallback content</p>" />);
    expect(screen.getByText('Fallback content')).toBeInTheDocument();
    expect(container.firstElementChild?.tagName).toBe('DIV');
  });

  it('has no axe violations', async () => {
    vi.stubGlobal('trustedTypes', undefined);
    const { SanitizedHtml } = await loadSanitizedHtml();
    const { container } = render(
      <SanitizedHtml as="section" html="<h2>Security</h2><p>All QR codes are generated locally.</p>" />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
