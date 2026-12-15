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

import { BookOpen, Code2, ExternalLink, Lock } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { getRepositoryTreeUrl, REPOSITORY_URL } from '@/data/repository';
import { isDangerousUrl } from '@/packages/core/security';

interface RustCrateSummary {
  name: string;
  summary: string;
  href: string;
}

interface ProtocolResourceLink {
  label: string;
  description: string;
  href: string;
  external: boolean;
}

const RUST_CRATES: readonly RustCrateSummary[] = [
  {
    name: 'fountain-bcur',
    summary: 'Unified Luby Transform fountain matrix solver and wallet-compatible BC-UR frame processor compiled to WebAssembly.',
    href: getRepositoryTreeUrl('crates/fountain-bcur'),
  },
  {
    name: 'prism-fec',
    summary: 'Prism outer forward error-correction code: non-systematic LT code over a sparse LDPC precode solved by Gaussian elimination.',
    href: getRepositoryTreeUrl('crates/prism-fec'),
  },
  {
    name: 'qr-decode',
    summary: 'Zero-dependency ISO/IEC 18004 QR decoder covering binarisation, finder alignment, perspective sampling, and Reed-Solomon recovery.',
    href: getRepositoryTreeUrl('crates/qr-decode'),
  },
];

const PROTOCOL_RESOURCES: readonly ProtocolResourceLink[] = [
  {
    label: 'QRCraftly GitHub repository',
    description: 'Full AGPL-3.0-or-later source code, tests, and reproducible build scripts.',
    href: REPOSITORY_URL,
    external: true,
  },
  {
    label: 'Rust workspace (crates/)',
    description: 'Zero-dependency Rust crates compiled to WebAssembly for encoding, decoding, and FEC.',
    href: getRepositoryTreeUrl('crates'),
    external: true,
  },
  {
    label: 'Optical transfer design docs',
    description: 'Architecture, wire protocol, receiver backpressure, and validation index (docs/optical-transfer/README.md).',
    href: `${REPOSITORY_URL}/blob/main/docs/optical-transfer/README.md`,
    external: true,
  },
  {
    label: 'Optical research notes',
    description: 'Rolling-shutter modulation, GPU decoding, and simulator ladder findings (docs/OPTICAL_RESEARCH.md).',
    href: `${REPOSITORY_URL}/blob/main/docs/OPTICAL_RESEARCH.md`,
    external: true,
  },
  {
    label: 'Developer integration guide',
    description: 'TypeScript recipes and Web Worker contracts for headless optical transfer.',
    href: '/guides/developer-integration-guide#optical-transfer',
    external: false,
  },
];

/**
 * Shared below-the-fold architecture overview for the optical file transfer routes
 * (`/file-transfer` and `/file-transfer/receive`), detailing the zero-dependency
 * AGPL-3.0-or-later Rust/WebAssembly crates, client-side Prism cryptography, and
 * canonical documentation links.
 * @returns The rendered architecture section.
 */
export function OpticalProtocolSection() {
  return (
    <section className="mt-2 border-t border-line-subtle pt-8 text-fg-soft" aria-labelledby="optical-protocol-heading">
      <SectionHeading
        id="optical-protocol-heading"
        eyebrow="Open Source · AGPL-3.0-or-later"
        title="Open-Source Protocol & Architecture"
        description="Every frame is encoded, encrypted, and decoded locally in your browser using zero-dependency Rust WebAssembly crates and Web Crypto."
        tone="accent"
        className="mb-6"
      />

      <div className="space-y-6">
        <Card padding="p-5">
          <SectionHeading
            level={3}
            icon={<Code2 className="size-4 text-accent" aria-hidden="true" />}
            eyebrow="Zero-Dependency Rust & WebAssembly Crates"
            className="mb-4"
          />
          <p className="mb-4 text-sm leading-relaxed text-fg-muted">
            QRCraftly&apos;s optical pipeline runs on in-house Rust crates licensed under <strong className="font-semibold text-fg">AGPL-3.0-or-later</strong> with zero third-party crate dependencies, compiled to WebAssembly so transfers work completely offline.
          </p>
          <ul className="grid list-none gap-3 sm:grid-cols-3">
            {RUST_CRATES.map((crate) => (
              <li key={crate.name} className="min-w-0 rounded-xl border border-line bg-surface-sunken p-4">
                <div className="mb-1.5">
                  {!isDangerousUrl(crate.href) && (
                    <a
                      href={crate.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-6 items-center gap-1.5 text-sm font-semibold text-accent underline-offset-2 hover:underline"
                    >
                      <code>{crate.name}</code>
                      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                    </a>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-fg-muted">{crate.summary}</p>
              </li>
            ))}
          </ul>
        </Card>

        <Card padding="p-5">
          <SectionHeading
            level={3}
            icon={<Lock className="size-4 text-accent" aria-hidden="true" />}
            eyebrow="Client-Side Cryptography"
            className="mb-3"
          />
          <p className="mb-4 text-sm leading-relaxed text-fg-muted">
            When <strong className="font-semibold text-fg">Private transfer</strong> is enabled, payload blocks are sealed before QR framing and opened only in browser memory on the receiving device:
          </p>
          <dl className="grid gap-3 sm:grid-cols-3">
            <div className="min-w-0 rounded-xl border border-line bg-surface-sunken p-3.5">
              <dt className="text-xs font-semibold text-fg">AES-256-GCM</dt>
              <dd className="mt-1 text-xs leading-relaxed text-fg-muted">
                Authenticated encryption via Web Crypto with unique per-block nonces and protocol associated data.
              </dd>
            </div>
            <div className="min-w-0 rounded-xl border border-line bg-surface-sunken p-3.5">
              <dt className="text-xs font-semibold text-fg">HKDF-SHA-256</dt>
              <dd className="mt-1 text-xs leading-relaxed text-fg-muted">
                Derives separate encryption and session-authentication keys from the per-transfer key code and manifest salt.
              </dd>
            </div>
            <div className="min-w-0 rounded-xl border border-line bg-surface-sunken p-3.5">
              <dt className="text-xs font-semibold text-fg">HMAC-SHA-256</dt>
              <dd className="mt-1 text-xs leading-relaxed text-fg-muted">
                Authenticates the private session ID at the frame header so frames from unrelated streams are rejected immediately.
              </dd>
            </div>
          </dl>
        </Card>

        <Card padding="p-5">
          <SectionHeading
            level={3}
            icon={<BookOpen className="size-4 text-accent" aria-hidden="true" />}
            eyebrow="Source Code & Protocol Documentation"
            className="mb-4"
          />
          <ul className="list-none space-y-3">
            {PROTOCOL_RESOURCES.map((resource) => {
              if (!isDangerousUrl(resource.href)) {
                return (
                  <li key={resource.href} className="min-w-0">
                    <a
                      href={resource.href}
                      target={resource.external ? '_blank' : undefined}
                      rel={resource.external ? 'noopener noreferrer' : undefined}
                      className="inline-flex min-h-6 items-center gap-1.5 text-sm font-semibold text-accent underline-offset-2 hover:underline"
                    >
                      <span>{resource.label}</span>
                      {resource.external && <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />}
                    </a>
                    <p className="text-xs leading-relaxed text-fg-muted">{resource.description}</p>
                  </li>
                );
              }
              return null;
            })}
          </ul>
        </Card>
      </div>
    </section>
  );
}
