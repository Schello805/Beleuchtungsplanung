import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { createPortal } from 'react-dom';
import { safeMapHtml } from '../utils/safeMapHtml';
import * as turf from '@turf/turf';
import type { Section, Helper } from '../utils/api';
import type { GeneratedSection } from '../utils/geo';
import { ChevronLeft, ChevronRight, LocateFixed } from 'lucide-react';

interface MapComponentProps {
  controlsTarget: HTMLElement | null;
  sections: Section[];
  previewSections: GeneratedSection[];
  helpers: Helper[];
  selectedSectionId: string | null;
  onSelectSection: (id: string | null) => void;
  focusSectionRequest?: { id: string; nonce: number } | null;
  extensionSectionId?: string | null;
  onExtensionTarget?: (lat: number, lon: number) => void;
  onCancelExtension?: () => void;
  splitSectionId?: string | null;
  onSplitTarget?: (lat: number, lon: number) => void;
  onCancelSplit?: () => void;
  // Stamp props (Direktes Zuweisen per Klick auf der Karte)
  activeStampHelperId?: string | null;
  onSelectStampHelper?: (id: string | null) => void;
  onStartAreaAssignment?: () => void;
  onCompleteAreaAssignment?: (side: 'left' | 'right' | 'both') => void;
  onCancelAreaAssignment?: () => void;
  // Preview interaction props
  focusedPreviewId?: string | null;
  onFocusPreviewSection?: (id: string | null) => void;
  // Interactive capture props
  captureMode: 'none' | 'segment' | 'custom_path' | 'point' | 'assign_area';
  segmentPoints: [number, number][];
  onMapClick: (lat: number, lon: number) => void;
  mapTileTheme: string;
  onMapTileThemeChange: (theme: string) => void;
  mapboxToken: string;
}

function toLeafletLineCoordinates(feature: any): L.LatLngExpression[] | L.LatLngExpression[][] {
  const lines = feature.geometry.type === 'MultiLineString'
    ? feature.geometry.coordinates
    : [feature.geometry.coordinates];
  const converted = lines.map((line: number[][]) => line.map(([lon, lat]) => [lat, lon] as [number, number]));
  return feature.geometry.type === 'MultiLineString' ? converted : converted[0];
}

const lightingSideLabel = (side?: Section['lighting_side']) => side === 'left'
  ? 'Straßenseite A (links in Richtung A → B)'
  : side === 'right'
    ? 'Straßenseite B (rechts in Richtung A → B)'
    : 'Beide Straßenseiten (Altbestand)';

function toLightingDisplayLines(section: Pick<Section, 'geojson' | 'lighting_side'>): L.LatLngExpression[][] {
  const geometry = section.geojson?.geometry;
  if (!geometry || !['LineString', 'MultiLineString'].includes(geometry.type)) return [];
  const sourceLines = geometry.type === 'MultiLineString'
    ? geometry.coordinates as number[][][]
    : [geometry.coordinates as number[][]];
  const side = section.lighting_side || 'both';
  // Turf joins the offset segments geometrically at bends. This is much more
  // stable than moving each vertex manually (which caused loops at junctions).
  const offsets = side === 'both' ? [-1.8, 1.8] : side === 'left' ? [-1.8] : [1.8];
  return offsets.flatMap(offset => sourceLines.map(line => {
    try {
      const shifted = turf.lineOffset(turf.lineString(line), offset, { units: 'meters' }).geometry.coordinates as number[][];
      return shifted.map(([lon, lat]) => [lat, lon] as [number, number]);
    } catch {
      return line.map(([lon, lat]) => [lat, lon] as [number, number]);
    }
  }));
}

export const MapComponent: React.FC<MapComponentProps> = ({
  controlsTarget,
  sections,
  previewSections,
  helpers,
  selectedSectionId,
  onSelectSection,
  focusSectionRequest,
  extensionSectionId,
  onExtensionTarget,
  onCancelExtension,
  splitSectionId,
  onSplitTarget,
  onCancelSplit,
  activeStampHelperId,
  onSelectStampHelper,
  onStartAreaAssignment,
  onCompleteAreaAssignment,
  onCancelAreaAssignment,
  focusedPreviewId,
  onFocusPreviewSection,
  captureMode,
  segmentPoints,
  onMapClick,
  mapTileTheme,
  onMapTileThemeChange,
  mapboxToken
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);

  const sectionsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const previewLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const captureLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const helperLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const currentLocationLayerRef = useRef<L.LayerGroup | null>(null);

  // The selected helper is a map focus, not an assignment tool.
  const [internalStampHelperId, setInternalStampHelperId] = useState<string | null>(null);

  const [areaAssignmentSide, setAreaAssignmentSide] = useState<'left' | 'right' | 'both'>('both');
  const [isLocating, setIsLocating] = useState(false);

  const activeHelperId = activeStampHelperId !== undefined ? activeStampHelperId : internalStampHelperId;

  const setStampHelper = (id: string | null) => {
    if (onSelectStampHelper) onSelectStampHelper(id);
    setInternalStampHelperId(id);
    const firstAssigned = id ? sections.find(section => section.assigned_helper_id === id) : undefined;
    onSelectSection(firstAssigned?.id || null);
  };

  const locateCurrentPosition = () => {
    if (!navigator.geolocation) {
      window.alert('Ihr Browser unterstützt keine Standortbestimmung.');
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(position => {
      setIsLocating(false);
      const map = mapRef.current;
      if (!map) return;
      const { latitude, longitude, accuracy } = position.coords;
      currentLocationLayerRef.current?.remove();
      const layer = L.layerGroup().addTo(map);
      L.circle([latitude, longitude], {
        radius: accuracy,
        color: '#0284C7',
        weight: 1,
        fillColor: '#38BDF8',
        fillOpacity: 0.16
      }).addTo(layer);
      L.circleMarker([latitude, longitude], {
        radius: 10,
        color: '#FFFFFF',
        weight: 3,
        fillColor: '#0284C7',
        fillOpacity: 1
      }).bindTooltip(`Sie sind hier (±${Math.round(accuracy)} m)`, { permanent: true, direction: 'top', offset: [0, -9] }).addTo(layer);
      currentLocationLayerRef.current = layer;
      map.setView([latitude, longitude], Math.max(map.getZoom(), 17), { animate: true });
    }, error => {
      setIsLocating(false);
      window.alert(error.code === error.PERMISSION_DENIED
        ? 'Bitte erlauben Sie den Standortzugriff im Browser.'
        : 'Ihr Standort konnte gerade nicht bestimmt werden.');
    }, { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 });
  };

  const handlePrevHelper = () => {
    if (helpers.length === 0) return;
    const idx = helpers.findIndex(h => h.id === activeHelperId);
    if (idx > 0) {
      setStampHelper(helpers[idx - 1].id);
    } else {
      setStampHelper(helpers[helpers.length - 1].id);
    }
  };

  const handleNextHelper = () => {
    if (helpers.length === 0) return;
    const idx = helpers.findIndex(h => h.id === activeHelperId);
    if (idx !== -1 && idx < helpers.length - 1) {
      setStampHelper(helpers[idx + 1].id);
    } else {
      setStampHelper(helpers[0].id);
    }
  };

  // Selecting a helper from either the finder or the sidebar immediately
  // reveals their first section; all of their sections receive a white outline.
  const previousFocusedHelper = useRef<string | null>(null);
  useEffect(() => {
    if (previousFocusedHelper.current === activeHelperId) return;
    previousFocusedHelper.current = activeHelperId || null;
    if (!activeHelperId) return;
    const firstAssigned = sections.find(section => section.assigned_helper_id === activeHelperId);
    if (firstAssigned && firstAssigned.id !== selectedSectionId) onSelectSection(firstAssigned.id);
  }, [activeHelperId, sections, selectedSectionId, onSelectSection]);

  // Helper to get tile configuration
  const getTileConfig = (theme: string, token: string) => {
    if (token.trim()) {
      if (theme === 'mapbox_satellite' || theme === 'satellite') {
        return {
          url: `https://api.mapbox.com/styles/v1/mapbox/satellite-streets-v12/tiles/{z}/{x}/{y}?access_token=${token.trim()}`,
          attribution: '&copy; Mapbox &copy; OpenStreetMap &copy; Maxar',
          maxZoom: 21,
          tileSize: 512,
          zoomOffset: -1
        };
      }
      if (theme === 'mapbox_streets' || theme === 'light' || theme === 'osm') {
        return {
          url: `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/{z}/{x}/{y}?access_token=${token.trim()}`,
          attribution: '&copy; Mapbox &copy; OpenStreetMap',
          maxZoom: 21,
          tileSize: 512,
          zoomOffset: -1
        };
      }
      if (theme === 'mapbox_dark' || theme === 'dark') {
        return {
          url: `https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/{z}/{x}/{y}?access_token=${token.trim()}`,
          attribution: '&copy; Mapbox &copy; OpenStreetMap',
          maxZoom: 21,
          tileSize: 512,
          zoomOffset: -1
        };
      }
    }

    // Free Open/Community Providers (100% Free, NO Watermarks, NO API Key Required)
    if (theme === 'satellite') {
      return {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        attribution: '&copy; Esri World Imagery &copy; Maxar',
        maxZoom: 19
      };
    }
    // Default (Dark, Light, OSM): Standard OpenStreetMap
    return {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19
    };
  };

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [49.17056, 10.56494],
      zoom: 15,
      zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    const cfg = getTileConfig(mapTileTheme, mapboxToken);
    const tileLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom || 19,
      tileSize: cfg.tileSize || 256,
      zoomOffset: cfg.zoomOffset || 0
    }).addTo(map);

    // Apply or remove dark tiles filter
    const isDark = (mapTileTheme === 'dark' || mapTileTheme === 'mapbox_dark') && !mapboxToken.trim();
    if (mapContainerRef.current) {
      if (isDark) {
        mapContainerRef.current.classList.add('dark-tiles');
      } else {
        mapContainerRef.current.classList.remove('dark-tiles');
      }
    }

    tileLayerRef.current = tileLayer;

    // Groups
    sectionsLayerGroupRef.current = L.layerGroup().addTo(map);
    previewLayerGroupRef.current = L.layerGroup().addTo(map);
    captureLayerGroupRef.current = L.layerGroup().addTo(map);
    helperLayerGroupRef.current = L.layerGroup().addTo(map);

    mapRef.current = map;
    const resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      currentLocationLayerRef.current = null;
    };
  }, []);

  // Update Tile Layer when mapTileTheme or token changes
  useEffect(() => {
    if (!mapRef.current) return;
    const cfg = getTileConfig(mapTileTheme, mapboxToken);

    if (tileLayerRef.current) {
      mapRef.current.removeLayer(tileLayerRef.current);
    }

    const newLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom || 19,
      tileSize: cfg.tileSize || 256,
      zoomOffset: cfg.zoomOffset || 0
    }).addTo(mapRef.current);

    // Apply or remove dark tiles filter
    const isDark = (mapTileTheme === 'dark' || mapTileTheme === 'mapbox_dark') && !mapboxToken.trim();
    if (mapContainerRef.current) {
      if (isDark) {
        mapContainerRef.current.classList.add('dark-tiles');
      } else {
        mapContainerRef.current.classList.remove('dark-tiles');
      }
    }

    // Keep tiles at the back
    newLayer.bringToBack();
    tileLayerRef.current = newLayer;
  }, [mapTileTheme, mapboxToken]);

  // Handle map click events
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (splitSectionId) {
        onSplitTarget?.(e.latlng.lat, e.latlng.lng);
      } else if (extensionSectionId) {
        onExtensionTarget?.(e.latlng.lat, e.latlng.lng);
      } else if (captureMode !== 'none') {
        onMapClick(e.latlng.lat, e.latlng.lng);
      }
    };

    map.on('click', handleClick);
    return () => {
      map.off('click', handleClick);
    };
  }, [captureMode, extensionSectionId, splitSectionId, onMapClick, onExtensionTarget, onSplitTarget]);

  // Cursor style
  useEffect(() => {
    if (!mapContainerRef.current) return;
    mapContainerRef.current.style.cursor = captureMode !== 'none' || extensionSectionId || splitSectionId ? 'crosshair' : 'grab';
  }, [captureMode, extensionSectionId, splitSectionId]);

  // Render Interactive Capture Points
  useEffect(() => {
    const group = captureLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const isTraceCapture = captureMode === 'custom_path' || captureMode === 'assign_area';
    const traceColor = captureMode === 'assign_area' ? '#10B981' : '#A855F7';
    if (isTraceCapture && segmentPoints.length > 1) {
      L.polyline(segmentPoints, {
        color: traceColor,
        weight: 5,
        opacity: 0.9,
        dashArray: '8, 6',
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(group);
    }

    if (segmentPoints.length > 0) {
      const start = segmentPoints[0];
      const startIcon = L.divIcon({
        className: 'custom-step-marker',
        html: `<div style="background:#10B981; width:26px; height:26px; border-radius:50%; display:flex; align-items:center; justify-content:center; color:white; font-weight:bold; box-shadow:0 0 10px #10B981; border:2px solid white;">A</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });
      L.marker([start[0], start[1]], { icon: startIcon })
        .bindTooltip(isTraceCapture ? 'Punkt 1' : 'Startpunkt (A)', { permanent: true, direction: 'top', offset: [0, -10] })
        .addTo(group);
    }

    if (isTraceCapture) {
      segmentPoints.slice(1).forEach((point, index) => {
        const number = index + 2;
        const icon = L.divIcon({
          className: 'custom-step-marker',
          html: `<div style="background:${traceColor}; width:24px; height:24px; border-radius:50%; display:flex; align-items:center; justify-content:center; color:white; font-weight:bold; box-shadow:0 0 10px ${traceColor}; border:2px solid white; font-size:11px;">${number}</div>`,
          iconSize: [24, 24],
          iconAnchor: [12, 12]
        });
        L.marker([point[0], point[1]], { icon })
          .bindTooltip(`Punkt ${number}`, { permanent: true, direction: 'top', offset: [0, -9] })
          .addTo(group);
      });
    } else if (segmentPoints.length > 1) {
      const end = segmentPoints[1];
      const endIcon = L.divIcon({
        className: 'custom-step-marker',
        html: `<div style="background:#EF4444; width:26px; height:26px; border-radius:50%; display:flex; align-items:center; justify-content:center; color:white; font-weight:bold; box-shadow:0 0 10px #EF4444; border:2px solid white;">B</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });
      L.marker([end[0], end[1]], { icon: endIcon })
        .bindTooltip('Zielpunkt (B)', { permanent: true, direction: 'top', offset: [0, -10] })
        .addTo(group);
    }
  }, [segmentPoints, captureMode]);

  // Imported Lichternacht stations stay visible as small blue markers. They
  // make proximity-based proposals understandable without replacing manual work.
  useEffect(() => {
    const group = helperLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();
    helpers
      .filter(helper => Number.isFinite(Number(helper.latitude)) && Number.isFinite(Number(helper.longitude)))
      .forEach(helper => {
        const icon = L.divIcon({
          className: 'lichternacht-station-marker',
          html: `<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#38BDF8;border:2px solid white;box-shadow:0 1px 5px rgba(15,23,42,.55);"><span style="display:block;transform:rotate(45deg);text-align:center;line-height:18px;font-size:11px;">★</span></div>`,
          iconSize: [22, 22], iconAnchor: [11, 22]
        });
        L.marker([Number(helper.latitude), Number(helper.longitude)], { icon })
          .on('click', () => {
            if (extensionSectionId) onExtensionTarget?.(Number(helper.latitude), Number(helper.longitude));
            else if (captureMode !== 'none') onMapClick(Number(helper.latitude), Number(helper.longitude));
            else setStampHelper(helper.id);
          })
          .bindTooltip(safeMapHtml`<strong>${helper.name}</strong>${helper.address ? `<br/>${helper.address}` : ''}<br/><span style="color:#0284C7">Lichternacht-Station</span>`, { direction: 'top' })
          .addTo(group);
      });
  }, [helpers, captureMode, extensionSectionId, onExtensionTarget, onMapClick, sections]);

  // Render Preview Sections
  useEffect(() => {
    const group = previewLayerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    if (!previewSections || previewSections.length === 0) return;
    previewSections.forEach(sec => {
      const isFocused = focusedPreviewId === sec.id;

      if (sec.type === 'line' && sec.geojson.geometry.type === 'LineString') {
        const displayLines = toLightingDisplayLines(sec as Pick<Section, 'geojson' | 'lighting_side'>);

        // Highlight halo if focused
        if (isFocused) {
          displayLines.forEach(displayLine => L.polyline(displayLine, {
            color: '#FFFFFF',
            weight: 12,
            opacity: 0.9
          }).addTo(group));
        }

        const polylines = displayLines.map(displayLine => L.polyline(displayLine, {
            color: sec.color,
            weight: isFocused ? 9 : 7,
            opacity: 0.95,
            dashArray: '8, 6',
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(group));
        const polyline = polylines[0];
        if (!polyline) return;

        // A / B labels sit on the offset line itself.  This makes the side
        // choice unambiguous before the organiser saves the preview.
        const sideLetter = sec.lighting_side === 'left' ? 'A' : sec.lighting_side === 'right' ? 'B' : null;
        if (sideLetter) {
          const center = polyline.getCenter();
          L.marker(center, {
            interactive: false,
            icon: L.divIcon({
              className: 'preview-side-label',
              html: safeMapHtml`<span style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:${sec.color};border:2px solid #FFFFFF;color:#FFFFFF;font:800 12px/1 Outfit,Arial,sans-serif;box-shadow:0 1px 5px rgba(15,23,42,.45);">${sideLetter}</span>`,
              iconSize: [22, 22],
              iconAnchor: [11, 11]
            })
          }).addTo(group);
        }

        polylines.forEach(line => line.on('click', () => {
          onFocusPreviewSection?.(sec.id);
        }));

        polyline.bindTooltip(
          safeMapHtml`<strong>${sec.label}</strong> (Vorschau)<br/>Länge: <strong>${sec.lengthMeters} m</strong><br/><span style="color:#EF4444; font-size:10px;">Bearbeitung unter Erfassen</span>`,
          { sticky: true }
        );

      } else if (sec.type === 'point' && sec.geojson.geometry.type === 'Point') {
        const [lon, lat] = sec.geojson.geometry.coordinates;

        const icon = L.divIcon({
          className: 'custom-point-marker',
          html: safeMapHtml`<div style="background:${sec.color}; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 0 15px ${sec.color}; border:2px solid #fff;">📍</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        });

        const marker = L.marker([lat, lon], { icon }).addTo(group);
        marker.bindTooltip(safeMapHtml`<strong>${sec.label}</strong> (Punkt-Vorschau)`);

        marker.on('click', () => onFocusPreviewSection?.(sec.id));

      }
    });

    // Deliberately do not fit bounds here. Searching or changing a preview must
    // never override the organiser's manually chosen position and zoom.
  }, [previewSections, focusedPreviewId]);

  // Smoothly zoom to focused preview section if clicked in sidebar
  useEffect(() => {
    if (!focusedPreviewId || !previewSections || previewSections.length === 0) return;
    const sec = previewSections.find(s => s.id === focusedPreviewId);
    if (!sec || !mapRef.current) return;

    if (sec.type === 'line' && sec.geojson?.geometry?.type === 'LineString') {
      const coords = sec.geojson.geometry.coordinates.map(c => [c[1], c[0]] as [number, number]);
      const bounds = L.latLngBounds(coords);
      if (bounds.isValid()) {
        mapRef.current.fitBounds(bounds, { padding: [80, 80], maxZoom: 18 });
      }
    } else if (sec.type === 'point' && sec.geojson?.geometry?.type === 'Point') {
      const [lon, lat] = sec.geojson.geometry.coordinates;
      mapRef.current.setView([lat, lon], 17);
    }
  }, [focusedPreviewId, previewSections]);

  // Sidebar drilldowns deliberately move the map. Regular clicks directly on
  // the map do not set this request, so editing never unexpectedly re-centres.
  const lastFocusRequest = useRef<typeof focusSectionRequest>(null);
  useEffect(() => {
    if (!focusSectionRequest || !mapRef.current || lastFocusRequest.current === focusSectionRequest) return;
    const section = sections.find(item => item.id === focusSectionRequest.id);
    if (!section?.geojson?.geometry) return;
    lastFocusRequest.current = focusSectionRequest;
    const geometry = section.geojson.geometry;
    if (geometry.type === 'Point') {
      const [lon, lat] = geometry.coordinates;
      mapRef.current.setView([lat, lon], 18, { animate: true });
      return;
    }
    if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') return;
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    const coordinates = lines.flat().map(([lon, lat]) => [lat, lon] as [number, number]);
    if (coordinates.length === 0) return;
    const bounds = L.latLngBounds(coordinates);
    if (bounds.isValid()) mapRef.current.fitBounds(bounds, { padding: [90, 90], maxZoom: 18, animate: true });
  }, [focusSectionRequest, sections]);

  // Render Saved Sections
  useEffect(() => {
    const group = sectionsLayerGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    sections.forEach(sec => {
      const isSelected = selectedSectionId === sec.id;
      const assignedHelper = helpers.find(h => h.id === sec.assigned_helper_id);
      const isAssigned = !!sec.assigned_helper_id;
      const helperName = assignedHelper?.name || sec.assigned_helper_name || 'Nicht zugewiesen';
      const lineColor = assignedHelper?.color || sec.color || '#F59E0B';

      const handleSectionClick = () => {
        if (captureMode !== 'none' || extensionSectionId || splitSectionId) return;
        onSelectSection(sec.id);
      };

      if (sec.type === 'line' && ['LineString', 'MultiLineString'].includes(sec.geojson?.geometry?.type)) {
        const coords = toLeafletLineCoordinates(sec.geojson);
        const displayLines = toLightingDisplayLines(sec);

        const isFocusedHelperSection = Boolean(activeHelperId && sec.assigned_helper_id === activeHelperId);
        if (isSelected || isFocusedHelperSection) {
          displayLines.forEach(displayLine => {
            if (isSelected) {
              // A restrained dotted cyan frame stays clear on every map style
              // without creating a large dark cap at the section endpoints.
              L.polyline(displayLine, {
                color: '#FFFFFF',
                weight: 14,
                opacity: 0.98,
                lineCap: 'round',
                lineJoin: 'round'
              }).addTo(group);
              L.polyline(displayLine, {
                color: '#06B6D4',
                weight: 9,
                opacity: 0.94,
                dashArray: '2 10',
                className: 'selected-section-animation',
                lineCap: 'round',
                lineJoin: 'round'
              }).addTo(group);
            } else {
              L.polyline(displayLine, {
                color: '#FFFFFF',
                weight: 11,
                opacity: 0.92
              }).addTo(group);
            }
          });

        }

        const polylines = displayLines.map(displayLine => L.polyline(displayLine, {
            color: lineColor,
            weight: isSelected ? 7 : 6,
            opacity: 0.95,
            dashArray: isAssigned ? undefined : '8, 8', // Strichliert = unzugewiesen!
            lineCap: 'round',
            lineJoin: 'round'
          }).addTo(group));
        const polyline = polylines[0] || L.polyline(coords).addTo(group);

        polylines.forEach(line => line.on('click', handleSectionClick));

        polyline.bindTooltip(
          safeMapHtml`<div style="font-family: Outfit, sans-serif; font-size:12px;">
            <strong style="font-size:13px;">${sec.label}</strong><br/>
            <span>Strecke: <b>${sec.lengthMeters} m</b></span><br/>
            <span>${lightingSideLabel(sec.lighting_side)}</span><br/>
            <div style="margin-top:3px;">
              ${isAssigned 
                ? `<span style="background:#10B98122; color:#10B981; font-weight:700; padding:2px 6px; border-radius:4px; font-size:11px;">✓ ${helperName}</span>` 
                : `<span style="background:#F59E0B22; color:#D97706; font-weight:700; padding:2px 6px; border-radius:4px; font-size:11px;">⚠️ FREI (Klick zum Zuweisen)</span>`
              }
            </div>
          </div>`,
          { sticky: true }
        );

      } else if (sec.type === 'point' && sec.geojson?.geometry?.type === 'Point') {
        const [lon, lat] = sec.geojson.geometry.coordinates;

        const icon = L.divIcon({
          className: 'custom-point-marker',
          html: safeMapHtml`<div style="background:${lineColor}; width:28px; height:28px; border-radius:50%; display:flex; align-items:center; justify-content:center; box-shadow:0 0 12px ${lineColor}; border:2px solid ${isSelected ? '#FFFFFF' : '#0F172A'}; font-size:14px;">📍</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        });

        const marker = L.marker([lat, lon], { icon }).addTo(group);
        marker.on('click', e => {
          if (extensionSectionId) onExtensionTarget?.(lat, lon);
          else if (captureMode !== 'none') onMapClick(lat, lon);
          else handleSectionClick();
          L.DomEvent.stopPropagation(e);
        });

        marker.bindTooltip(safeMapHtml`<strong>${sec.label}</strong> (Punkt)<br/>Helfer: <b>${helperName}</b>`, { sticky: true });


      }
    });
  }, [sections, selectedSectionId, helpers, activeHelperId, onSelectSection, captureMode, extensionSectionId, splitSectionId, onMapClick, onExtensionTarget]);

  const selectedHelper = helpers.find(helper => helper.id === activeHelperId);
  const selectedHelperSections = sections.filter(section => section.assigned_helper_id === activeHelperId);
  const helperMeters = selectedHelperSections.reduce((sum, section) => sum + (section.lengthMeters ?? section.length_meters), 0);
  const showHelperArea = () => {
    const bounds = L.latLngBounds([]);
    selectedHelperSections.forEach(section => bounds.extend(L.geoJSON(section.geojson).getBounds()));
    if (bounds.isValid()) mapRef.current?.fitBounds(bounds, { padding: [40, 40], maxZoom: 18 });
  };
  const controls = <div className="map-command-bar">
    <div className="map-command-row">
      <label className="map-helper-search">Helfer auf der Karte
        <select aria-label="Helfer auf der Karte" value={activeHelperId || ''} onChange={event => setStampHelper(event.target.value || null)}>
          <option value="">Alle Bereiche anzeigen</option>
          {helpers.map(helper => {
            const assigned = sections.filter(section => section.assigned_helper_id === helper.id);
            const meters = assigned.reduce((sum, section) => sum + (section.lengthMeters ?? section.length_meters), 0);
            return <option key={helper.id} value={helper.id}>{helper.name} ({assigned.length} Abs. · {Math.round(meters)} m)</option>;
          })}
        </select>
      </label>
      <label className="map-style-select">Kartenansicht
        <select aria-label="Kartenansicht" value={mapTileTheme.startsWith('mapbox_') ? mapTileTheme === 'mapbox_dark' ? 'dark' : mapTileTheme === 'mapbox_satellite' ? 'satellite' : 'light' : mapTileTheme} onChange={event => onMapTileThemeChange(event.target.value)}>
          <option value="osm">Straßenkarte</option><option value="light">Hell</option><option value="dark">Dunkel</option><option value="satellite">Satellit</option>
        </select>
      </label>
      <button type="button" className="map-location-action" onClick={locateCurrentPosition} disabled={isLocating} aria-busy={isLocating}><LocateFixed size={17} />{isLocating ? 'Standort wird gesucht …' : 'Mein Standort'}</button>
    </div>
    {selectedHelper && <div className="map-helper-context">
      <span className="map-helper-color" style={{ background: selectedHelper.color || '#F59E0B' }} />
      <strong>{selectedHelper.name}</strong><span>{selectedHelperSections.length} {selectedHelperSections.length === 1 ? 'Abschnitt' : 'Abschnitte'} · {Math.round(helperMeters)} m</span>
      <div className="map-helper-actions">
        <button type="button" onClick={handlePrevHelper} aria-label="Vorheriger Helfer"><ChevronLeft size={17} /></button>
        <button type="button" onClick={handleNextHelper} aria-label="Nächster Helfer"><ChevronRight size={17} /></button>
        <button type="button" onClick={showHelperArea} disabled={!selectedHelperSections.length}>Bereich zeigen</button>
        <button type="button" onClick={onStartAreaAssignment} disabled={captureMode !== 'none'}>Bereich zuweisen</button>
        <button type="button" onClick={() => setStampHelper(null)}>Auswahl aufheben</button>
      </div>
    </div>}
    {(captureMode !== 'none' || extensionSectionId || splitSectionId) && <div className="map-task-bar" role="status" tabIndex={-1}>
      <span>
        {captureMode === 'segment' && (segmentPoints.length === 0 ? 'Klicken Sie auf die Straße für Startpunkt A.' : 'Klicken Sie auf die Straße für Endpunkt B.')}
        {captureMode === 'custom_path' && `Zeichnen Sie den Weg durch Klicks auf der Karte. ${segmentPoints.length} Punkte gesetzt.`}
        {captureMode === 'point' && 'Klicken Sie auf die Karte, um den Einzelpunkt zu setzen.'}
        {captureMode === 'assign_area' && `Zeichnen Sie den zuzuweisenden Bereich. ${segmentPoints.length} Punkte gesetzt.`}
        {extensionSectionId && 'Klicken Sie auf die nächste Station oder den Zielpunkt für die Verlängerung.'}
        {splitSectionId && 'Klicken Sie auf die gewünschte Teilstelle des Abschnitts.'}
      </span>
      {captureMode === 'assign_area' && <>
        <label>Straßenseite<select value={areaAssignmentSide} onChange={event => setAreaAssignmentSide(event.target.value as 'left' | 'right' | 'both')}><option value="left">Seite A</option><option value="both">Beide Seiten</option><option value="right">Seite B</option></select></label>
        <button type="button" className="primary-action" disabled={segmentPoints.length < 2} onClick={() => onCompleteAreaAssignment?.(areaAssignmentSide)}>Fest zuordnen</button>
      </>}
      <button type="button" onClick={() => { if (extensionSectionId) onCancelExtension?.(); else if (splitSectionId) onCancelSplit?.(); else onCancelAreaAssignment?.(); }}>Abbrechen</button>
    </div>}
  </div>;
  return <>
    {controlsTarget && createPortal(controls, controlsTarget)}
    <div className="planner-map-canvas" ref={mapContainerRef} />
  </>;
};
