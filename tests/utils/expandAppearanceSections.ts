import { fireEvent } from '@testing-library/react';

/**
 * Expands every collapsed appearance accordion section (Brand Templates, Pattern & Colors, Logo,
 * Mosaic Image, Layout, Border & Frame, Advanced Mode) so tests can reach controls by role.
 * @param root - Element to search within (defaults to the document body).
 */
export function expandAppearanceSections(root: ParentNode = document.body): void {
  const collapsed = root.querySelectorAll<HTMLButtonElement>('button[id^="accordion-button-"][aria-expanded="false"]');
  collapsed.forEach((button) => {
    fireEvent.click(button);
  });
}
