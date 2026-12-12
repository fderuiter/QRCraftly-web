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

import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createLazyInput, createSkeletonPlaceholder } from './createLazyInput';

interface SampleProps {
  label: string;
}

describe('createLazyInput', () => {
  it('renders the placeholder on the server without invoking the loader or Suspense', () => {
    const loader = vi.fn(() => Promise.resolve({ default: ({ label }: SampleProps) => <div>{label}</div> }));
    const Placeholder = () => <div data-testid="ssr-placeholder">Loading…</div>;
    const LazySample = createLazyInput<SampleProps>(loader, Placeholder, 'LazySample');

    const html = renderToString(createElement(LazySample, { label: 'Hello' }));

    expect(html).toContain('data-testid="ssr-placeholder"');
    expect(html).not.toContain('Hello');
    expect(html).not.toContain('<!--$');
    expect(loader).not.toHaveBeenCalled();
  });

  it('shows the placeholder while the lazy chunk is pending and renders the loaded component once resolved', async () => {
    let resolveLoader!: (mod: { default: React.FC<SampleProps> }) => void;
    const loader = vi.fn(
      () =>
        new Promise<{ default: React.FC<SampleProps> }>((resolve) => {
          resolveLoader = resolve;
        })
    );
    const Placeholder = createSkeletonPlaceholder(['h-10 w-full rounded-lg', 'h-24 w-full rounded-lg']);
    const LazySample = createLazyInput<SampleProps>(loader, Placeholder, 'LazySample');

    const { container } = render(<LazySample label="Loaded Form" />);

    expect(loader).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
    expect(screen.queryByText('Loaded Form')).not.toBeInTheDocument();

    await act(async () => {
      resolveLoader({ default: ({ label }) => <p>{label}</p> });
    });

    expect(await screen.findByText('Loaded Form')).toBeInTheDocument();
  });
});
