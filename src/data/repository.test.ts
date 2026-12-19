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

import { describe, expect, it } from 'vitest';
import {
  getRepositoryBlobUrl,
  getRepositoryDiscussionsUrl,
  getRepositoryIssueUrl,
  getRepositorySourceUrl,
  getRepositoryTreeUrl,
  REPOSITORY_URL,
} from './repository';

describe('repository URL helpers', () => {
  it('builds canonical tree/main URLs for repository subpaths', () => {
    expect(getRepositoryTreeUrl('crates/qr-encode')).toBe(`${REPOSITORY_URL}/tree/main/crates/qr-encode`);
    expect(getRepositoryTreeUrl('/src/packages/link-safety/')).toBe(`${REPOSITORY_URL}/tree/main/src/packages/link-safety`);
  });

  it('falls back to REPOSITORY_URL when tree subpath is omitted or blank', () => {
    expect(getRepositoryTreeUrl()).toBe(REPOSITORY_URL);
    expect(getRepositoryTreeUrl('')).toBe(REPOSITORY_URL);
    expect(getRepositoryTreeUrl('  /  ')).toBe(REPOSITORY_URL);
  });

  it('builds canonical blob/main URLs for repository file subpaths', () => {
    expect(getRepositoryBlobUrl('docs/PLEDGE.md')).toBe(`${REPOSITORY_URL}/blob/main/docs/PLEDGE.md`);
    expect(getRepositoryBlobUrl('/docs/public/SELF_HOSTING.md/')).toBe(`${REPOSITORY_URL}/blob/main/docs/public/SELF_HOSTING.md`);
  });

  it('supports custom refs for blob URLs and falls back to main when ref is blank', () => {
    expect(getRepositoryBlobUrl('docs/RUST.md', 'v0.17.0')).toBe(`${REPOSITORY_URL}/blob/v0.17.0/docs/RUST.md`);
    expect(getRepositoryBlobUrl('/CONTRIBUTING.md/', ' /abc1234/ ')).toBe(`${REPOSITORY_URL}/blob/abc1234/CONTRIBUTING.md`);
    expect(getRepositoryBlobUrl('docs/RUST.md', '')).toBe(`${REPOSITORY_URL}/blob/main/docs/RUST.md`);
    expect(getRepositoryBlobUrl('docs/RUST.md', '  /  ')).toBe(`${REPOSITORY_URL}/blob/main/docs/RUST.md`);
  });

  it('falls back to REPOSITORY_URL when blob subpath is omitted or blank', () => {
    expect(getRepositoryBlobUrl()).toBe(REPOSITORY_URL);
    expect(getRepositoryBlobUrl('')).toBe(REPOSITORY_URL);
    expect(getRepositoryBlobUrl('  /  ')).toBe(REPOSITORY_URL);
    expect(getRepositoryBlobUrl('', 'v0.17.0')).toBe(REPOSITORY_URL);
  });

  it('routes getRepositorySourceUrl to tree or blob based on kind', () => {
    expect(getRepositorySourceUrl({ subpath: 'crates/qr-encode' })).toBe(`${REPOSITORY_URL}/tree/main/crates/qr-encode`);
    expect(getRepositorySourceUrl({ subpath: 'crates/qr-encode', kind: 'tree' })).toBe(`${REPOSITORY_URL}/tree/main/crates/qr-encode`);
    expect(getRepositorySourceUrl({ subpath: 'docs/PLEDGE.md', kind: 'blob' })).toBe(`${REPOSITORY_URL}/blob/main/docs/PLEDGE.md`);
    expect(getRepositorySourceUrl({ subpath: '  ', kind: 'blob' })).toBe(REPOSITORY_URL);
    expect(getRepositorySourceUrl({})).toBe(REPOSITORY_URL);
  });

  it('builds the canonical new-issue URL from REPOSITORY_URL', () => {
    expect(getRepositoryIssueUrl()).toBe(`${REPOSITORY_URL}/issues/new`);
  });

  it('builds the canonical discussions URL from REPOSITORY_URL', () => {
    expect(getRepositoryDiscussionsUrl()).toBe(`${REPOSITORY_URL}/discussions`);
  });
});
