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

/**
 * Canonical public GitHub repository URL for QRCraftly (GNU AGPL v3.0).
 * Referenced by the shared app shell, trust pages, guides and structured data.
 */
export const REPOSITORY_URL = 'https://github.com/fderuiter/QRCraftly-web';

/** A labelled link to a repository subpath (or the repository root when omitted). */
export interface RepositorySourceLink {
  /** Short human-readable link label. */
  label: string;
  /** Optional repository-relative directory or file path (for example `crates/qr-encode`). */
  subpath?: string;
  /** Target path kind on GitHub (`'tree'` for directories, `'blob'` for files). Defaults to `'tree'`. */
  kind?: 'tree' | 'blob';
}

function cleanSubpath(subpath?: string): string | undefined {
  return subpath?.trim().replace(/^\/+|\/+$/g, '');
}

/**
 * Builds a canonical GitHub tree URL on the `main` branch for a repository subpath,
 * or returns {@link REPOSITORY_URL} when no subpath is given.
 * @param subpath - Optional repository-relative directory path (for example `'crates/qr-encode'`).
 * @returns Canonical GitHub URL.
 */
export function getRepositoryTreeUrl(subpath?: string): string {
  const clean = cleanSubpath(subpath);
  return clean ? `${REPOSITORY_URL}/tree/main/${clean}` : REPOSITORY_URL;
}

/**
 * Builds a canonical GitHub blob URL on a branch, tag, or commit ref for a repository file path,
 * or returns {@link REPOSITORY_URL} when no subpath is given.
 * @param subpath - Optional repository-relative file path (for example `'docs/PLEDGE.md'`).
 * @param ref - Git ref (branch, tag, or commit SHA). Defaults to `'main'`.
 * @returns Canonical GitHub URL.
 */
export function getRepositoryBlobUrl(subpath?: string, ref = 'main'): string {
  const clean = cleanSubpath(subpath);
  const cleanRef = cleanSubpath(ref) || 'main';
  return clean ? `${REPOSITORY_URL}/blob/${cleanRef}/${clean}` : REPOSITORY_URL;
}

/**
 * Builds a canonical GitHub tree or blob URL for a {@link RepositorySourceLink},
 * defaulting to `'tree'` when `kind` is omitted.
 * @param link - Source link specifying an optional `subpath` and `kind`.
 * @returns Canonical GitHub URL.
 */
export function getRepositorySourceUrl(link: Pick<RepositorySourceLink, 'subpath' | 'kind'>): string {
  return link.kind === 'blob' ? getRepositoryBlobUrl(link.subpath) : getRepositoryTreeUrl(link.subpath);
}

/**
 * Returns the canonical GitHub new-issue URL for reporting bugs or documentation issues.
 * @returns Canonical GitHub new-issue URL.
 */
export function getRepositoryIssueUrl(): string {
  return `${REPOSITORY_URL}/issues/new`;
}

/**
 * Returns the canonical GitHub Discussions URL for questions, usage help, and ideas.
 * @returns Canonical GitHub Discussions URL.
 */
export function getRepositoryDiscussionsUrl(): string {
  return `${REPOSITORY_URL}/discussions`;
}
