// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SectionInspector } from './SectionInspector';
import type { Helper, Section } from '../utils/api';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const section: Section = {
  id: 'section-1', street_name: 'Teststraße', section_index: 1, label: 'Teststraße · Abschnitt 1',
  length_meters: 50, color: '#F59E0B', type: 'line', lighting_side: 'left', notes: 'Bestehende Notiz', created_at: '',
  geojson: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[10.56, 49.17], [10.561, 49.17]] } },
};
const helpers: Helper[] = [{ id: 'helper-1', name: 'Helfer Eins', color: '#00F', created_at: '' }];

describe('fixed section inspector', () => {
  let container: HTMLDivElement;
  let root: Root;
  const callbacks = () => ({
    onClose: vi.fn(), onUpdateSectionHelper: vi.fn().mockResolvedValue(undefined),
    onUpdateSectionLightingSide: vi.fn().mockResolvedValue(undefined), onUpdateSectionNotes: vi.fn().mockResolvedValue(undefined),
    onMergeSections: vi.fn().mockResolvedValue(undefined), onDeleteSection: vi.fn().mockResolvedValue(undefined),
  });
  let actions: ReturnType<typeof callbacks>;
  const render = async (value: Section = section) => {
    await act(async () => { root.render(<SectionInspector key={value.id} section={value} sections={[value]} helpers={helpers} {...actions} />); });
  };
  const editNotes = async (value: string) => {
    const textarea = container.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, value);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const save = async () => {
    await act(async () => { container.querySelector<HTMLButtonElement>('.inspector-save')!.click(); });
  };
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container);
    root = createRoot(container); actions = callbacks();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('preserves an unsaved draft when the same section receives a remote update', async () => {
    await render();
    await editNotes('Mein ungespeicherter Entwurf');
    expect(container.querySelector('[data-section-dirty="true"]')).not.toBeNull();
    await render({ ...section, notes: 'Fremde Änderung', assigned_helper_id: 'helper-1' });
    expect(container.querySelector('textarea')!.value).toBe('Mein ungespeicherter Entwurf');
    expect(container.querySelector('[data-planning-editor="true"]')).not.toBeNull();
  });

  it('keeps the draft dirty and reports a rejected note save', async () => {
    actions.onUpdateSectionNotes.mockRejectedValue(new Error('Planung wurde geändert'));
    await render(); await editNotes('Nicht verlieren'); await save();
    expect(actions.onUpdateSectionNotes).toHaveBeenCalledWith(section.id, 'Nicht verlieren');
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Planung wurde geändert');
    expect(container.querySelector('textarea')!.value).toBe('Nicht verlieren');
    expect(container.querySelector('[data-section-dirty="true"]')).not.toBeNull();
  });

  it('clears the dirty guard after a successful explicit note save', async () => {
    await render(); await editNotes('Gespeicherte Notiz'); await save();
    expect(actions.onUpdateSectionNotes).toHaveBeenCalledWith(section.id, 'Gespeicherte Notiz');
    expect(container.querySelector('[data-section-dirty="true"]')).toBeNull();
    expect(container.querySelector('[data-planning-editor]')).toBeNull();
    expect(container.querySelector('[role="status"]')!.textContent).toBe('Notiz gespeichert.');
  });

  it('assigns the selected helper with the matching id and name', async () => {
    await render();
    await act(async () => {
      const select = container.querySelector<HTMLSelectElement>('#inspector-helper')!;
      select.value = 'helper-1'; select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(actions.onUpdateSectionHelper).toHaveBeenCalledWith(section.id, 'helper-1', 'Helfer Eins');
  });
});
