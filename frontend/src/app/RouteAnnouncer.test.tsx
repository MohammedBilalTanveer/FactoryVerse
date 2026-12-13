import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { RouteAnnouncer, pageTitleFor } from './RouteAnnouncer';

let go: (to: string) => void = () => undefined;
function Nav() {
  const navigate = useNavigate();
  go = (to) => void navigate(to);
  return null;
}

describe('RouteAnnouncer', () => {
  it('names every page and treats the world routes as one page', () => {
    expect(pageTitleFor('/').key).toBe(pageTitleFor('/assets/CNC-01').key);
    expect(pageTitleFor('/knowledge').title).toBe('Knowledge Library');
    expect(pageTitleFor('/configuration/x').title).toBe('Configuration');
  });

  it('sets the title and focuses main on a page change, but not on load or asset selection', () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <RouteAnnouncer />
        <Nav />
        <main id="main" tabIndex={-1} />
      </MemoryRouter>,
    );
    const main = screen.getByRole('main');
    expect(document.title).toBe('Factory World · FactoryVerse');
    expect(main).not.toHaveFocus();
    act(() => go('/assets/CNC-01'));
    expect(main).not.toHaveFocus();
    act(() => go('/maintenance'));
    expect(document.title).toBe('Maintenance · FactoryVerse');
    expect(main).toHaveFocus();
  });
  it('leaves the cursor in a text box when the assistant opens a page, and restores the title on sign-out', () => {
    document.title = 'FactoryVerse';
    const { unmount } = render(
      <MemoryRouter initialEntries={['/']}>
        <RouteAnnouncer />
        <Nav />
        <input aria-label="Message" />
        <main id="main" tabIndex={-1} />
      </MemoryRouter>,
    );
    screen.getByLabelText('Message').focus();
    act(() => go('/maintenance'));
    expect(screen.getByLabelText('Message')).toHaveFocus();
    expect(document.title).toBe('Maintenance · FactoryVerse');
    unmount();
    expect(document.title).toBe('FactoryVerse');
  });
});
