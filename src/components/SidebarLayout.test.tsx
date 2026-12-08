// @vitest-environment jsdom
import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from './Sidebar';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const makeProps = (): React.ComponentProps<typeof Sidebar> => ({
  sections: [], streets: [], helpers: [{ id: 'h1', name: 'Bäckerei Beispiel', email: 'planung@example.test, verein@example.test', created_at: '' }],
  selectedSectionId: null,
  onSelectSection: vi.fn(), onUpdateSectionHelper: vi.fn(), onDeleteSection: vi.fn(),
  onAddHelper: vi.fn().mockResolvedValue(undefined), onUpdateHelper: vi.fn().mockResolvedValue(undefined), onDeleteHelper: vi.fn().mockResolvedValue(undefined),
  onOpenPrintView: vi.fn(), onExportBackup: vi.fn(), onImportBackup: vi.fn(), onResetDatabase: vi.fn(), onBatchAssign: vi.fn().mockResolvedValue(undefined),
  onSelectStampHelper: vi.fn(), onShowMap: vi.fn()
});
const navigate = (label: string) => {
  const button = [...host.querySelectorAll<HTMLButtonElement>('nav[aria-label="Planungsbereiche"] button')].find(item => item.textContent === label);
  if (!button) throw new Error(`Missing navigation: ${label}`);
  act(() => button.click());
  return button;
};

describe('fixed planning sidebar', () => {
  it('preserves the mounted capture form and its draft while changing planning areas', () => {
    let mounts = 0;
    const Probe = () => {
      useEffect(() => { mounts++; }, []);
      return <input aria-label="Entwurf Straße" defaultValue="" />;
    };
    act(() => root.render(<Sidebar {...makeProps()} capturePanel={<Probe />} />));
    const capture = host.querySelector<HTMLElement>('[aria-label="Straßen und Wege erfassen"]')!;
    expect(capture.hidden).toBe(true);
    const captureTab = navigate('Erfassen');
    expect(captureTab.getAttribute('aria-current')).toBe('page');
    expect(capture.hidden).toBe(false);
    const draft = host.querySelector<HTMLInputElement>('[aria-label="Entwurf Straße"]')!;
    draft.value = 'Kirchstraße';
    const helperTab = navigate('Helfer');
    expect(helperTab.getAttribute('aria-current')).toBe('page');
    expect(captureTab.hasAttribute('aria-current')).toBe(false);
    expect(capture.hidden).toBe(true);
    navigate('Erfassen');
    expect(host.querySelector('[aria-label="Entwurf Straße"]')).toBe(draft);
    expect(draft.value).toBe('Kirchstraße');
    expect(mounts).toBe(1);
    expect(host.querySelectorAll('nav[aria-label="Planungsbereiche"] [aria-current="page"]')).toHaveLength(1);
  });

  it('shows helper contact details and clear actions, and returns to the map on a drilldown', () => {
    const props = makeProps();
    act(() => root.render(<Sidebar {...props} />));
    navigate('Helfer');
    const card = host.querySelector<HTMLElement>('.helper-list-card')!;
    expect(card.textContent).toContain('Bäckerei Beispiel');
    expect(card.textContent).toContain('planung@example.test, verein@example.test');
    expect(card.textContent).toContain('0 Abschnitte');
    const actions = [...card.querySelectorAll<HTMLButtonElement>('.helper-list-actions button')];
    expect(actions.map(button => button.textContent?.trim())).toContain('Mail');
    expect(actions.map(button => button.textContent?.trim())).toContain('Bearbeiten');
    expect(card.querySelector('[aria-label="Helfer Bäckerei Beispiel löschen"]')).toBeTruthy();
    act(() => actions.find(button => button.textContent?.includes('Auf Karte'))!.click());
    expect(props.onSelectStampHelper).toHaveBeenCalledWith('h1');
    expect(props.onShowMap).toHaveBeenCalledOnce();
    act(() => actions.find(button => button.textContent?.includes('Bearbeiten'))!.click());
    expect(host.querySelector('textarea')?.value).toBe('planung@example.test, verein@example.test');
  });
});
