import { useEffect, useMemo, useState } from 'react';
import { X, MapPin, Scissors, MoveUpRight, Trash2, Combine, Save } from 'lucide-react';
import * as turf from '@turf/turf';
import type { Helper, Section } from '../utils/api';

type Action = void | Promise<void>;
interface SectionInspectorProps {
  section: Section;
  sections: Section[];
  helpers: Helper[];
  onClose: () => void;
  onUpdateSectionHelper: (id: string, helperId: string | null, helperName: string | null) => Action;
  onUpdateSectionLightingSide: (id: string, side: 'left' | 'right' | 'both') => Action;
  onUpdateSectionNotes: (id: string, notes: string) => Action;
  onMergeSections: (firstId: string, secondId: string) => Action;
  onDeleteSection: (id: string) => Action;
  onStartExtension?: (id: string) => void;
  onExtendToNearestSection?: (id: string) => Action;
  onStartSplit?: (id: string) => void;
}

const meters = (section: Section) => Math.round(section.length_meters ?? section.lengthMeters ?? 0);

export function SectionInspector({ section, sections, helpers, onClose, onUpdateSectionHelper, onUpdateSectionLightingSide, onUpdateSectionNotes, onMergeSections, onDeleteSection, onStartExtension, onExtendToNearestSection, onStartSplit }: SectionInspectorProps) {
  const [notes, setNotes] = useState(section.notes || '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [mergeId, setMergeId] = useState('');
  useEffect(() => {
    if (!dirty) setNotes(section.notes || '');
  }, [section.notes, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const helperLoads = useMemo(() => {
    const loads = new Map<string, { count: number; meters: number }>();
    for (const item of sections) {
      if (!item.assigned_helper_id) continue;
      const current = loads.get(item.assigned_helper_id) || { count: 0, meters: 0 };
      current.count += 1; current.meters += meters(item);
      loads.set(item.assigned_helper_id, current);
    }
    return loads;
  }, [sections]);
  const mergeCandidates = useMemo(() => {
    if (section.type !== 'line' || section.geojson.geometry.type !== 'LineString') return [];
    const coordinates = section.geojson.geometry.coordinates;
    if (coordinates.length < 2) return [];
    const ends = [coordinates[0], coordinates[coordinates.length - 1]];
    return sections.filter(candidate => {
      if (candidate.id === section.id || candidate.type !== 'line' || candidate.street_name !== section.street_name || (candidate.lighting_side || 'both') !== (section.lighting_side || 'both') || candidate.geojson.geometry.type !== 'LineString') return false;
      const other = candidate.geojson.geometry.coordinates;
      if (other.length < 2) return false;
      return ends.some(first => [other[0], other[other.length - 1]].some(second => turf.distance(turf.point(first), turf.point(second), { units: 'meters' }) <= 25));
    });
  }, [section, sections]);

  const run = async (action: () => Action) => {
    if (busy) return;
    setBusy(true); setError(''); setSaved(false);
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : 'Die Änderung konnte nicht gespeichert werden.'); }
    finally { setBusy(false); }
  };
  const saveNotes = () => run(async () => {
    await onUpdateSectionNotes(section.id, notes);
    setDirty(false); setSaved(true);
  });
  const assignedHelper = helpers.find(helper => helper.id === section.assigned_helper_id);
  const side = section.lighting_side || 'both';

  return <aside className="section-inspector" aria-label="Ausgewählten Abschnitt bearbeiten" data-section-dirty={dirty ? 'true' : undefined} data-planning-editor={dirty ? 'true' : undefined} aria-busy={busy}>
    <header className="inspector-header">
      <div><span className="inspector-eyebrow">AUSGEWÄHLTER ABSCHNITT</span><h2>{section.label || section.street_name}</h2></div>
      <button type="button" className="inspector-close" onClick={onClose} disabled={busy} aria-label="Abschnittsdetails schließen"><X size={18} /></button>
    </header>
    <div className="inspector-content">
      <div className="inspector-summary"><MapPin size={16} /><span>{section.street_name}</span><strong>{section.type === 'point' ? 'Einzelpunkt' : `${meters(section)} m`}</strong></div>
      <div className="inspector-assignment"><span className="inspector-status-dot" style={{ background: assignedHelper?.color || (section.assigned_helper_id ? '#10B981' : '#F59E0B') }} />{assignedHelper?.name || section.assigned_helper_name || 'Noch nicht zugewiesen'}</div>

      <label className="inspector-field" htmlFor="inspector-helper">Zuständiger Helfer
        <select id="inspector-helper" value={section.assigned_helper_id || ''} disabled={busy} onChange={event => {
          const helper = helpers.find(item => item.id === event.target.value);
          void run(() => onUpdateSectionHelper(section.id, helper?.id || null, helper?.name || null));
        }}>
          <option value="">Nicht zugewiesen</option>
          {helpers.map(helper => {
            const load = helperLoads.get(helper.id) || { count: 0, meters: 0 };
            return <option key={helper.id} value={helper.id}>{helper.name} ({load.count} Abschnitt{load.count === 1 ? '' : 'e'} · {load.meters} m)</option>;
          })}
        </select>
      </label>
      {section.assigned_helper_id && <button type="button" className="inspector-text-action" disabled={busy} onClick={() => { void run(() => onUpdateSectionHelper(section.id, null, null)); }}>Zuweisung lösen</button>}

      {section.type === 'line' && <label className="inspector-field" htmlFor="inspector-lighting">Zu schmückende Straßenseite
        <select id="inspector-lighting" value={side} disabled={busy} onChange={event => { void run(() => onUpdateSectionLightingSide(section.id, event.target.value as 'left' | 'right' | 'both')); }}>
          <option value="left">Seite A · links in Richtung A → B</option>
          <option value="right">Seite B · rechts in Richtung A → B</option>
          {side === 'both' && <option value="both">Beide Straßenseiten (Altbestand)</option>}
        </select>
      </label>}

      <label className="inspector-field" htmlFor="inspector-notes">Notizen für Helfer und Organisation
        <textarea id="inspector-notes" rows={3} value={notes} onChange={event => { setNotes(event.target.value); setDirty(true); setSaved(false); }} disabled={busy} placeholder="Zum Beispiel: Eingang freihalten oder Materialhinweis …" />
      </label>
      <button type="button" className="inspector-save" disabled={busy || !dirty} onClick={saveNotes}><Save size={15} />{busy && dirty ? 'Wird gespeichert …' : 'Notiz speichern'}</button>
      {dirty && <p className="inspector-note">Die Notiz ist noch nicht gespeichert.</p>}
      {saved && <p className="inspector-note" role="status">Notiz gespeichert.</p>}
      {error && <p className="inspector-error" role="alert">{error}</p>}

      {section.type === 'line' && <details className="inspector-geometry">
        <summary>Verlauf bearbeiten</summary>
        <p>Wählen Sie eine Aktion und anschließend den gewünschten Punkt auf der Karte.</p>
        <div className="inspector-actions">
          {onStartSplit && <button type="button" disabled={busy} onClick={() => onStartSplit(section.id)}><Scissors size={15} />Teilen</button>}
          {onStartExtension && <button type="button" disabled={busy} onClick={() => onStartExtension(section.id)}><MoveUpRight size={15} />Verlängern</button>}
          {onExtendToNearestSection && <button type="button" disabled={busy} onClick={() => { void run(() => onExtendToNearestSection(section.id)); }}>Bis zum nächsten Abschnitt</button>}
        </div>
        {mergeCandidates.length > 0 && <div className="inspector-merge">
          <label className="inspector-field" htmlFor="inspector-merge">Angrenzenden Abschnitt zusammenführen
            <select id="inspector-merge" value={mergeCandidates.some(item => item.id === mergeId) ? mergeId : ''} disabled={busy} onChange={event => setMergeId(event.target.value)}>
              <option value="">Abschnitt auswählen …</option>
              {mergeCandidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.label} · {meters(candidate)} m</option>)}
            </select>
          </label>
          <button type="button" disabled={busy || !mergeCandidates.some(item => item.id === mergeId)} onClick={() => { void run(() => onMergeSections(section.id, mergeId)); }}><Combine size={15} />Zusammenführen</button>
        </div>}
      </details>}
      <div className="inspector-danger-zone"><button type="button" className="inspector-delete" disabled={busy} onClick={() => { void run(() => onDeleteSection(section.id)); }}><Trash2 size={15} />Abschnitt löschen</button></div>
    </div>
  </aside>;
}
