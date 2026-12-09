import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from '../../../tests/utils/axe';
import { describe, it, expect } from 'vitest';
import { Accordion, AccordionItem } from './Accordion';

describe('Accordion Component Accessibility', () => {
  it('should have zero accessibility violations when collapsed', async () => {
    const { container } = render(
      <Accordion>
        <AccordionItem title="Item 1">
          Content 1
        </AccordionItem>
      </Accordion>
    );
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('should have zero accessibility violations when expanded', async () => {
    const { container } = render(
      <Accordion>
        <AccordionItem title="Item 1" defaultOpen={true}>
          Content 1
        </AccordionItem>
      </Accordion>
    );
    const results = await axe(container);
    expect(results).toHaveNoViolations();

    const button = screen.getByRole('button', { name: 'Item 1' });
    const panel = screen.getByRole('region', { name: 'Item 1' });
    expect(button).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveAttribute('aria-labelledby', button.id);
  });

  it('should have zero accessibility violations after toggling state', async () => {
    const { container } = render(
      <Accordion>
        <AccordionItem title="Item 1">
          Content 1
        </AccordionItem>
      </Accordion>
    );
    
    // Initially collapsed
    let results = await axe(container);
    expect(results).toHaveNoViolations();
    
    // Expand
    const button = screen.getByRole('button', { name: 'Item 1' });
    await userEvent.click(button);
    
    // Check expanded state
    results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});

describe('Accordion focus visibility and corner radii', () => {
  it('does not apply overflow-hidden to the outer wrapper and rounds the disclosure button', async () => {
    const { container } = render(
      <Accordion>
        <AccordionItem title="Appearance">
          Panel body
        </AccordionItem>
      </Accordion>
    );

    const button = screen.getByRole('button', { name: 'Appearance' });
    const outerWrapper = container.firstElementChild?.firstElementChild;

    expect(outerWrapper).not.toBeNull();
    expect(outerWrapper).not.toHaveClass('overflow-hidden');
    expect(outerWrapper).toHaveClass('rounded-xl', 'mb-4');

    // Collapsed: all four inner corners rounded to fit inside the 1px rounded-xl border
    expect(button).toHaveClass('rounded-[calc(var(--radius-xl)-1px)]');
    expect(button).not.toHaveClass('rounded-none');
    expect(button).not.toHaveClass('rounded-b-none');

    // Expanded: bottom corners flatten while top corners remain rounded
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveClass('rounded-[calc(var(--radius-xl)-1px)]', 'rounded-b-none');

    // Collapsed again: bottom rounding is restored
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveClass('rounded-[calc(var(--radius-xl)-1px)]');
    expect(button).not.toHaveClass('rounded-b-none');
  });
});

describe('Accordion hash links', () => {
  it('opens when the URL hash points inside a collapsed panel', () => {
    window.history.replaceState(null, '', '#deep-target');
    Element.prototype.scrollIntoView = () => {};
    render(
      <AccordionItem title="Details">
        <h3 id="deep-target">Deep heading</h3>
      </AccordionItem>
    );
    expect(screen.getByRole('button', { name: 'Details' })).toHaveAttribute('aria-expanded', 'true');
    window.history.replaceState(null, '', window.location.pathname);
  });
});
