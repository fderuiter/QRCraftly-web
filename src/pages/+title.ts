import type { PageContext } from 'vike/types';

/**
 * The document title, from the page's content (see `+data.ts`). It runs in the browser on
 * client-side navigation, so it must not import the content registry itself.
 * @param pageContext - The page being rendered.
 * @returns The title.
 */
export default function title(pageContext: PageContext): string {
  const data = pageContext.data;
  if (typeof data === 'object' && data !== null && 'title' in data && typeof data.title === 'string') {
    return data.title;
  }
  return 'QRCraftly';
}
