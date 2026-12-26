import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import maplibreWorkerUrl from 'url:maplibre-gl/dist/maplibre-gl-worker.mjs';
import fallbackMetadataUrl from 'url:../data/significant_month.meta.json';
import fallbackSnapshotUrl from 'url:../data/significant_month.geojson';
import tectonicPlatesUrl from 'url:../data/PB2002_boundaries.json';

import '../scss/app.scss';
/**
 * @import {
 *   DepthBucket,
 *   EarthquakeFeature,
 *   EarthquakeFeatureCollection,
 *   FallbackReceipt,
 *   FeedMode,
 * } from '../../types/earthquake.d.ts'
 */
import {
  DAY_MS,
  createDataSources,
  fetchFeatureCollection,
  fetchJson,
  findFeatureById,
  filterFeatures,
  getFeedStatus,
  getLegendEntries,
  getMagnitudeColor,
  getRefreshTimelineIndex,
  selectStrongest,
  summarizeFeatures,
  validateFallbackReceipt,
} from './earthquake-data.js';

maplibregl.setWorkerUrl(new URL(maplibreWorkerUrl, window.location.href).href);

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/fiord';
/** @type {import('geojson').FeatureCollection} */
const EMPTY_COLLECTION = Object.freeze({
  type: 'FeatureCollection',
  features: [],
});
const dataSources = createDataSources(
  tectonicPlatesUrl,
  fallbackSnapshotUrl,
  fallbackMetadataUrl
);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/**
 * @template {HTMLElement} ElementType
 * @param {string} id
 * @param {new () => ElementType} ElementConstructor
 * @returns {ElementType}
 */
function requiredElement(id, ElementConstructor) {
  const element = document.getElementById(id);
  if (!(element instanceof ElementConstructor)) {
    throw new Error(`Required element #${id} has the wrong type or is missing`);
  }
  return element;
}

/**
 * @param {ParentNode} parent
 * @param {string} selector
 */
function requiredSelector(parent, selector) {
  const element = parent.querySelector(selector);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Required element ${selector} is missing`);
  }
  return element;
}

const elements = {
  'feed-state': requiredElement('feed-state', HTMLElement),
  'feed-label': requiredElement('feed-label', HTMLElement),
  'feed-detail': requiredElement('feed-detail', HTMLElement),
  'refresh-data': requiredElement('refresh-data', HTMLButtonElement),
  'summary-count': requiredElement('summary-count', HTMLElement),
  'summary-strongest': requiredElement('summary-strongest', HTMLElement),
  'summary-shallow': requiredElement('summary-shallow', HTMLElement),
  'place-search': requiredElement('place-search', HTMLInputElement),
  'magnitude-filter': requiredElement('magnitude-filter', HTMLInputElement),
  'magnitude-output': requiredElement('magnitude-output', HTMLOutputElement),
  'depth-filter': requiredElement('depth-filter', HTMLSelectElement),
  'window-filter': requiredElement('window-filter', HTMLSelectElement),
  'filter-summary': requiredElement('filter-summary', HTMLElement),
  'focus-strongest': requiredElement('focus-strongest', HTMLButtonElement),
  'reset-filters': requiredElement('reset-filters', HTMLButtonElement),
  'event-list': requiredElement('event-list', HTMLOListElement),
  'result-count': requiredElement('result-count', HTMLElement),
  'panel-notice': requiredElement('panel-notice', HTMLParagraphElement),
  'panel-toggle': requiredElement('panel-toggle', HTMLButtonElement),
  'atlas-panel-body': requiredElement('atlas-panel-body', HTMLDivElement),
  'projection-toggle': requiredElement('projection-toggle', HTMLButtonElement),
  'toggle-events': requiredElement('toggle-events', HTMLInputElement),
  'toggle-heat': requiredElement('toggle-heat', HTMLInputElement),
  'toggle-plates': requiredElement('toggle-plates', HTMLInputElement),
  'magnitude-legend': requiredElement('magnitude-legend', HTMLDivElement),
  'event-detail': requiredElement('event-detail', HTMLElement),
  'close-detail': requiredElement('close-detail', HTMLButtonElement),
  'event-detail-title': requiredElement('event-detail-title', HTMLElement),
  'detail-magnitude': requiredElement('detail-magnitude', HTMLElement),
  'detail-time': requiredElement('detail-time', HTMLParagraphElement),
  'detail-depth': requiredElement('detail-depth', HTMLElement),
  'detail-status': requiredElement('detail-status', HTMLElement),
  'detail-felt': requiredElement('detail-felt', HTMLElement),
  'detail-significance': requiredElement('detail-significance', HTMLElement),
  'detail-alert': requiredElement('detail-alert', HTMLElement),
  'detail-coordinates': requiredElement('detail-coordinates', HTMLElement),
  'detail-source': requiredElement('detail-source', HTMLAnchorElement),
  'map-message': requiredElement('map-message', HTMLDivElement),
  'timeline-play': requiredElement('timeline-play', HTMLButtonElement),
  'timeline-date': requiredElement('timeline-date', HTMLElement),
  'timeline-start': requiredElement('timeline-start', HTMLElement),
  'timeline-end': requiredElement('timeline-end', HTMLElement),
  'timeline-scrubber': requiredElement('timeline-scrubber', HTMLInputElement),
  'timeline-window': requiredElement('timeline-window', HTMLDivElement),
  'earthquake-map': requiredElement('earthquake-map', HTMLDivElement),
};

const atlasShell = requiredSelector(document, '.atlas-shell');
const atlasPanel = requiredSelector(document, '.atlas-panel');
const panelToggleIcon = requiredSelector(
  elements['panel-toggle'],
  '[aria-hidden]'
);
const panelToggleLabel = requiredSelector(
  elements['panel-toggle'],
  '.visually-hidden'
);
const timelinePlayIcon = requiredSelector(elements['timeline-play'], 'span');

/**
 * @type {{
 *   allFeatures: EarthquakeFeature[],
 *   filteredFeatures: EarthquakeFeature[],
 *   feedGeneratedAt: number | null,
 *   snapshotMetadata: Readonly<FallbackReceipt> | null,
 *   selectedId: string | null,
 *   timelineIndex: number,
 *   windowDays: number,
 *   isGlobe: boolean,
 *   mapReady: boolean,
 *   hasMapError: boolean,
 *   loadSequence: number,
 *   playbackId: number | null,
 * }}
 */
const state = {
  allFeatures: [],
  filteredFeatures: [],
  feedGeneratedAt: null,
  snapshotMetadata: null,
  selectedId: null,
  timelineIndex: 29,
  windowDays: 7,
  isGlobe: true,
  mapReady: false,
  hasMapError: false,
  loadSequence: 0,
  playbackId: null,
};

const hoverPopup = new maplibregl.Popup({
  closeButton: false,
  closeOnClick: false,
  offset: 12,
  className: 'event-hover-popup',
});

const map = new maplibregl.Map({
  container: 'earthquake-map',
  style: MAP_STYLE,
  center: [12, 18],
  zoom: 1.35,
  minZoom: 0.6,
  maxZoom: 14,
  maxPitch: 75,
  attributionControl: false,
  hash: false,
  canvasContextAttributes: { antialias: true },
});

map.addControl(
  new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }),
  'top-right'
);
map.addControl(new maplibregl.FullscreenControl(), 'top-right');

/**
 * @param {string} id
 * @returns {maplibregl.GeoJSONSource | null}
 */
function getGeoJsonSource(id) {
  const source = map.getSource(id);
  return source && 'setData' in source
    ? /** @type {maplibregl.GeoJSONSource} */ (source)
    : null;
}

/**
 * @param {EarthquakeFeature[]} features
 * @returns {import('geojson').FeatureCollection<
 *   import('geojson').Point,
 *   import('../../types/earthquake.d.ts').EarthquakeProperties
 * >}
 */
function eventCollection(features) {
  return { type: 'FeatureCollection', features };
}

/**
 * @param {string | number | Date} value
 * @param {Intl.DateTimeFormatOptions} [options]
 */
function formatDate(value, options = {}) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...options,
  }).format(new Date(value));
}

/** @param {string | number | Date} value */
function formatShortDate(value) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  }).format(new Date(value));
}

/** @param {string | number | Date} value */
function formatDateTime(value) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).format(new Date(value));
}

/** @param {unknown} value */
function magnitudeText(value) {
  return Number.isFinite(Number(value))
    ? `M${Number(value).toFixed(1)}`
    : 'M N/A';
}

function getCurrentTimeWindow() {
  if (state.feedGeneratedAt == null) {
    throw new Error('Feed generation time is unavailable');
  }
  const end = state.feedGeneratedAt - (29 - state.timelineIndex) * DAY_MS;
  return { start: end - state.windowDays * DAY_MS, end };
}

/**
 * @param {Exclude<FeedMode, 'loading'>} mode
 * @param {string} [detail]
 */
function setFeedState(mode, detail = '') {
  const status = getFeedStatus({
    mode,
    feedGeneratedAt: state.feedGeneratedAt,
    snapshotMetadata: state.snapshotMetadata,
  });
  elements['feed-state'].dataset.tone = status.tone;
  elements['feed-label'].textContent = status.label;
  elements['feed-detail'].textContent = detail || status.detail;
}

function setLoadingState() {
  elements['feed-state'].dataset.tone = 'loading';
  elements['feed-label'].textContent = 'Connecting to USGS';
  elements['feed-detail'].textContent = 'Requesting the latest monthly feed...';
  elements['refresh-data'].disabled = true;
}

/**
 * @param {EarthquakeFeatureCollection} collection
 * @param {string} label
 */
function reportRejectedFeatures(collection, label) {
  if (!collection.metadata.rejectedCount) return;
  console.warn(
    `${label} rejected ${collection.metadata.rejectedCount} malformed earthquake feature(s).`
  );
}

/** @param {string} message */
function setMapMessage(message) {
  elements['map-message'].textContent = message;
  elements['map-message'].hidden = !message;
}

function renderLegend() {
  const fragment = document.createDocumentFragment();
  getLegendEntries().forEach(({ color, label }) => {
    const item = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.style.backgroundColor = color;
    item.append(swatch, document.createTextNode(label));
    fragment.append(item);
  });
  elements['magnitude-legend'].replaceChildren(fragment);
}

function renderSummary() {
  const summary = summarizeFeatures(state.filteredFeatures);
  elements['summary-count'].textContent = summary.count.toLocaleString();
  elements['summary-strongest'].textContent = magnitudeText(
    summary.strongestMagnitude
  );
  elements['summary-shallow'].textContent =
    summary.shallowCount.toLocaleString();
  elements['result-count'].textContent =
    `${summary.count.toLocaleString()} result${summary.count === 1 ? '' : 's'}`;
  elements['focus-strongest'].disabled = !selectStrongest(
    state.filteredFeatures
  );
}

function syncProjectionControl() {
  const nextLabel = state.isGlobe ? 'Mercator' : 'Globe';
  elements['projection-toggle'].textContent = nextLabel;
  elements['projection-toggle'].disabled = !state.mapReady;
  elements['projection-toggle'].setAttribute(
    'aria-label',
    `Switch map projection to ${nextLabel}`
  );
}

function renderTimeline() {
  const generatedAt = state.feedGeneratedAt;
  elements['timeline-window'].textContent = `${state.windowDays}-day window`;
  elements['timeline-scrubber'].value = String(state.timelineIndex);
  if (generatedAt == null) {
    elements['timeline-date'].textContent = 'Not available';
    elements['timeline-start'].textContent = 'Not available';
    elements['timeline-end'].textContent = 'Not available';
    return;
  }
  const fullStart = generatedAt - 29 * DAY_MS;
  const { end } = getCurrentTimeWindow();
  elements['timeline-date'].textContent = formatDate(end, { weekday: 'short' });
  elements['timeline-start'].textContent = formatShortDate(fullStart);
  elements['timeline-end'].textContent = formatShortDate(generatedAt);
}

function renderFilterSummary() {
  const minMagnitude = Number(elements['magnitude-filter'].value);
  const depthLabel =
    elements['depth-filter'].selectedOptions
      .item(0)
      ?.textContent?.split(' - ')
      .at(0) ?? 'All depths';
  const windowLabel =
    state.windowDays === 1 ? '1 day' : `${state.windowDays} days`;
  elements['magnitude-output'].textContent = `M${minMagnitude}+`;
  elements['filter-summary'].textContent =
    `M${minMagnitude}+ | ${depthLabel.toLowerCase()} | ${windowLabel}`;
}

/** @returns {Exclude<DepthBucket, 'unknown'>} */
function getSelectedDepth() {
  const value = elements['depth-filter'].value;
  if (value === 'shallow' || value === 'intermediate' || value === 'deep') {
    return value;
  }
  return 'all';
}

/**
 * @param {EarthquakeFeature[]} features
 * @param {number} [limit]
 */
function topEvents(features, limit = 5) {
  return [...features]
    .sort(
      (left, right) =>
        right.properties.mag - left.properties.mag ||
        right.properties.sig - left.properties.sig ||
        right.properties.time - left.properties.time ||
        left.id.localeCompare(right.id)
    )
    .slice(0, limit);
}

function syncSelectedListItem() {
  for (const button of elements['event-list'].querySelectorAll(
    'button[data-event-id]'
  )) {
    const isSelected =
      state.selectedId != null &&
      button.getAttribute('data-event-id') === state.selectedId;
    button.classList.toggle('is-selected', isSelected);
    if (isSelected) {
      button.setAttribute('aria-current', 'true');
    } else {
      button.removeAttribute('aria-current');
    }
  }
}

function renderEventList() {
  const fragment = document.createDocumentFragment();
  topEvents(state.filteredFeatures).forEach((feature) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const magnitude = document.createElement('strong');
    const copy = document.createElement('span');
    const place = document.createElement('b');
    const detail = document.createElement('small');

    button.type = 'button';
    button.dataset.eventId = feature.id;
    magnitude.textContent = magnitudeText(feature.properties.mag);
    magnitude.style.setProperty(
      '--magnitude-color',
      getMagnitudeColor(feature.properties.mag)
    );
    place.textContent = feature.properties.place;
    detail.textContent = `${formatDateTime(feature.properties.time)} | ${feature.properties.depth.toFixed(1)} km deep`;
    copy.append(place, detail);
    button.append(magnitude, copy);
    item.append(button);
    fragment.append(item);
  });

  if (!fragment.childNodes.length) {
    const item = document.createElement('li');
    item.className = 'empty-result';
    item.textContent = 'No observed events match this exact window.';
    fragment.append(item);
  }

  elements['event-list'].replaceChildren(fragment);
  syncSelectedListItem();
}

function updateMapSources() {
  const collection = eventCollection(state.filteredFeatures);
  getGeoJsonSource('earthquake-heat')?.setData(collection);
  getGeoJsonSource('earthquake-events')?.setData(collection);
}

function applyFilters() {
  if (state.feedGeneratedAt == null) {
    state.filteredFeatures = [];
    closeDetail();
    updateMapSources();
    renderSummary();
    renderTimeline();
    renderFilterSummary();
    renderEventList();
    return;
  }
  const { start, end } = getCurrentTimeWindow();
  state.filteredFeatures = filterFeatures(state.allFeatures, {
    minMagnitude: Number(elements['magnitude-filter'].value),
    depth: getSelectedDepth(),
    startTime: start,
    endTime: end,
    query: elements['place-search'].value,
  });

  if (state.selectedId) {
    const selectedFeature = findFeatureById(
      state.filteredFeatures,
      state.selectedId
    );
    if (selectedFeature) {
      selectEvent(selectedFeature, { moveMap: false });
    } else {
      closeDetail();
    }
  }

  updateMapSources();
  renderSummary();
  renderTimeline();
  renderFilterSummary();
  renderEventList();
}

/**
 * @param {keyof typeof elements} id
 * @param {string} value
 */
function setDetailText(id, value) {
  elements[id].textContent = value;
}

/**
 * @param {EarthquakeFeature | null | undefined} feature
 * @param {{moveMap?: boolean}} [options]
 */
function selectEvent(feature, { moveMap = true } = {}) {
  if (!feature) return;
  hoverPopup.remove();
  state.selectedId = feature.id;
  const properties = feature.properties;
  const [longitude, latitude] = feature.geometry.coordinates;

  setDetailText('detail-magnitude', magnitudeText(properties.mag));
  elements['detail-magnitude'].style.color = getMagnitudeColor(properties.mag);
  setDetailText('event-detail-title', properties.place);
  setDetailText('detail-time', formatDateTime(properties.time));
  setDetailText('detail-depth', `${properties.depth.toFixed(1)} km`);
  setDetailText(
    'detail-status',
    `${properties.status} | ${properties.magType}`
  );
  setDetailText(
    'detail-felt',
    properties.felt == null ? 'Not reported' : properties.felt.toLocaleString()
  );
  setDetailText('detail-significance', properties.sig.toLocaleString());
  setDetailText(
    'detail-alert',
    `${properties.alert ? properties.alert.toUpperCase() : 'None'}${properties.tsunami ? ' | tsunami flag' : ''}`
  );
  setDetailText(
    'detail-coordinates',
    `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`
  );

  if (properties.sourceUrl) {
    elements['detail-source'].href = properties.sourceUrl;
    elements['detail-source'].removeAttribute('aria-disabled');
    elements['detail-source'].textContent = 'Open official USGS event';
  } else {
    elements['detail-source'].removeAttribute('href');
    elements['detail-source'].setAttribute('aria-disabled', 'true');
    elements['detail-source'].textContent = 'USGS event link unavailable';
  }

  elements['event-detail'].hidden = false;
  atlasShell.classList.add('has-detail');
  syncSelectedListItem();
  getGeoJsonSource('selected-event')?.setData(eventCollection([feature]));
  if (moveMap) {
    map.flyTo({
      center: [longitude, latitude],
      zoom: Math.max(map.getZoom(), 5.2),
      duration: reducedMotion.matches ? 0 : 1100,
      essential: false,
    });
  }
}

/** @param {{restoreFocus?: boolean}} [options] */
function closeDetail({ restoreFocus = false } = {}) {
  const previousId = state.selectedId;
  const focusInsideDetail = elements['event-detail'].contains(
    document.activeElement
  );
  state.selectedId = null;
  elements['event-detail'].hidden = true;
  atlasShell.classList.remove('has-detail');
  syncSelectedListItem();
  getGeoJsonSource('selected-event')?.setData(EMPTY_COLLECTION);

  if (restoreFocus && focusInsideDetail) {
    const matchingButton = previousId
      ? Array.from(
          elements['event-list'].querySelectorAll('button[data-event-id]')
        ).find(
          (button) =>
            button instanceof HTMLButtonElement &&
            button.dataset.eventId === previousId
        )
      : null;
    if (matchingButton instanceof HTMLButtonElement) {
      matchingButton.focus();
    } else if (!elements['focus-strongest'].disabled) {
      elements['focus-strongest'].focus();
    }
  }
}

/** @param {{silent?: boolean}} [options] */
async function loadData({ silent = false } = {}) {
  const sequence = state.loadSequence + 1;
  state.loadSequence = sequence;
  if (!silent) setLoadingState();
  try {
    const collection = await fetchFeatureCollection(
      dataSources.liveEarthquakes
    );
    if (sequence !== state.loadSequence) return;
    reportRejectedFeatures(collection, 'Live USGS feed');
    state.allFeatures = collection.features;
    state.feedGeneratedAt = collection.metadata.generated;
    state.snapshotMetadata = null;
    state.timelineIndex = getRefreshTimelineIndex(state.timelineIndex, {
      silent,
    });
    setFeedState('live');
    elements['panel-notice'].hidden = true;
  } catch (liveError) {
    if (sequence !== state.loadSequence) return;
    if (silent && state.allFeatures.length > 0 && !state.snapshotMetadata) {
      console.warn(
        'Background USGS refresh failed; keeping the last accepted live feed.',
        liveError
      );
      elements['panel-notice'].textContent =
        'Background refresh failed. Showing the last accepted live USGS feed.';
      elements['panel-notice'].hidden = false;
      return;
    }
    console.warn(
      'Unable to load the live USGS monthly feed; using the labeled fallback.',
      liveError
    );
    try {
      const [collection, metadata] = await Promise.all([
        fetchFeatureCollection(dataSources.fallbackSnapshot),
        fetchJson(dataSources.fallbackMetadata),
      ]);
      if (sequence !== state.loadSequence) return;
      reportRejectedFeatures(collection, 'Bundled USGS fallback');
      const receipt = validateFallbackReceipt(collection, metadata);
      state.allFeatures = collection.features;
      state.snapshotMetadata = receipt;
      state.feedGeneratedAt = collection.metadata.generated;
      state.timelineIndex = getRefreshTimelineIndex(state.timelineIndex, {
        silent,
      });
      setFeedState('fallback');
      elements['panel-notice'].textContent =
        'The live monthly feed is unavailable. The map is showing a narrower, committed snapshot of significant events only.';
      elements['panel-notice'].hidden = false;
    } catch (fallbackError) {
      if (sequence !== state.loadSequence) return;
      console.error(
        'Unable to load live or fallback earthquake data.',
        fallbackError
      );
      state.allFeatures = [];
      state.filteredFeatures = [];
      state.feedGeneratedAt = null;
      state.snapshotMetadata = null;
      elements['feed-state'].dataset.tone = 'error';
      elements['feed-label'].textContent = 'Earthquake data unavailable';
      elements['feed-detail'].textContent =
        'Neither the live feed nor bundled fallback could be read.';
      elements['panel-notice'].textContent =
        'Map controls remain available, but no event claims are shown.';
      elements['panel-notice'].hidden = false;
    }
  } finally {
    if (sequence === state.loadSequence) {
      if (!state.allFeatures.length) stopPlayback();
      elements['refresh-data'].disabled = false;
      elements['timeline-scrubber'].disabled = !state.allFeatures.length;
      elements['timeline-play'].disabled =
        !state.allFeatures.length || reducedMotion.matches;
      applyFilters();
    }
  }
}

function addEarthquakeLayers() {
  const firstLabel = map
    .getStyle()
    .layers.find(({ type }) => type === 'symbol')?.id;
  map.addSource('tectonic-plates', {
    type: 'geojson',
    data: dataSources.tectonicPlates,
  });
  map.addSource('earthquake-heat', { type: 'geojson', data: EMPTY_COLLECTION });
  map.addSource('earthquake-events', {
    type: 'geojson',
    data: EMPTY_COLLECTION,
    cluster: true,
    clusterMaxZoom: 4,
    clusterRadius: 42,
    promoteId: 'eventId',
  });
  map.addSource('selected-event', {
    type: 'geojson',
    data: EMPTY_COLLECTION,
    promoteId: 'eventId',
  });

  map.addLayer(
    {
      id: 'tectonic-lines',
      type: 'line',
      source: 'tectonic-plates',
      paint: {
        'line-color': '#85a2ac',
        'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.55, 8, 1.4],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.32, 6, 0.65],
        'line-dasharray': [2, 2],
      },
    },
    firstLabel
  );
  map.addLayer(
    {
      id: 'earthquake-heat',
      type: 'heatmap',
      source: 'earthquake-heat',
      maxzoom: 6,
      paint: {
        'heatmap-weight': [
          'interpolate',
          ['linear'],
          ['get', 'mag'],
          0,
          0.08,
          7,
          1,
        ],
        'heatmap-intensity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          0,
          0.7,
          6,
          1.8,
        ],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 5, 6, 26],
        'heatmap-opacity': [
          'interpolate',
          ['linear'],
          ['zoom'],
          0,
          0.72,
          5,
          0.42,
          6,
          0,
        ],
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0,
          'rgba(117,199,255,0)',
          0.25,
          'rgba(116,219,193,0.45)',
          0.5,
          'rgba(242,223,116,0.62)',
          0.75,
          'rgba(243,163,75,0.76)',
          1,
          'rgba(255,62,94,0.92)',
        ],
      },
    },
    firstLabel
  );
  map.addLayer({
    id: 'event-clusters',
    type: 'circle',
    source: 'earthquake-events',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': [
        'step',
        ['get', 'point_count'],
        'rgba(117,199,255,0.76)',
        100,
        'rgba(242,223,116,0.82)',
        500,
        'rgba(255,62,94,0.86)',
      ],
      'circle-radius': ['step', ['get', 'point_count'], 14, 100, 20, 500, 27],
      'circle-stroke-color': 'rgba(244,239,225,0.8)',
      'circle-stroke-width': 1,
      'circle-blur': 0.05,
    },
  });
  map.addLayer({
    id: 'event-cluster-count',
    type: 'symbol',
    source: 'earthquake-events',
    filter: ['has', 'point_count'],
    layout: {
      'text-field': ['get', 'point_count_abbreviated'],
      'text-size': 11,
      'text-font': ['Noto Sans Regular'],
    },
    paint: { 'text-color': '#071016' },
  });
  map.addLayer({
    id: 'event-points',
    type: 'circle',
    source: 'earthquake-events',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-radius': [
        'interpolate',
        ['linear'],
        ['zoom'],
        2,
        ['interpolate', ['linear'], ['get', 'mag'], 0, 2.5, 7, 9],
        10,
        ['interpolate', ['linear'], ['get', 'mag'], 0, 5, 7, 26],
      ],
      'circle-color': [
        'step',
        ['get', 'mag'],
        '#75c7ff',
        2,
        '#74dbc1',
        3,
        '#f2df74',
        4,
        '#f3a34b',
        5,
        '#ef6848',
        6,
        '#ff3e5e',
      ],
      'circle-opacity': 0.88,
      'circle-stroke-color': '#f4efe1',
      'circle-stroke-width': [
        'interpolate',
        ['linear'],
        ['zoom'],
        2,
        0.4,
        8,
        1.3,
      ],
    },
  });
  map.addLayer({
    id: 'selected-event-halo',
    type: 'circle',
    source: 'selected-event',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 11, 10, 34],
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
      'circle-opacity': 0.95,
    },
  });
}

/**
 * @param {maplibregl.MapGeoJSONFeature | undefined} renderedFeature
 * @returns {EarthquakeFeature | null}
 */
function eventFromMapFeature(renderedFeature) {
  const rawId = renderedFeature?.properties?.eventId ?? renderedFeature?.id;
  if (rawId == null) return null;
  const featureId = String(rawId);
  return state.filteredFeatures.find(({ id }) => id === featureId) ?? null;
}

function bindMapInteractions() {
  map.on('click', 'event-clusters', async (event) => {
    const cluster = event.features?.[0];
    if (!cluster) return;
    const source = getGeoJsonSource('earthquake-events');
    const clusterId = Number(cluster.properties?.cluster_id);
    if (
      !source ||
      !Number.isSafeInteger(clusterId) ||
      cluster.geometry.type !== 'Point'
    ) {
      return;
    }
    try {
      const zoom = await source.getClusterExpansionZoom(clusterId);
      map.easeTo({
        center: /** @type {[number, number]} */ (
          cluster.geometry.coordinates.slice(0, 2)
        ),
        zoom,
        duration: reducedMotion.matches ? 0 : 650,
      });
    } catch {
      return;
    }
  });

  map.on('mouseenter', 'event-clusters', () => {
    map.getCanvas().style.cursor = 'pointer';
  });
  map.on('mouseleave', 'event-clusters', () => {
    map.getCanvas().style.cursor = '';
  });

  map.on('click', 'event-points', (event) => {
    const feature = eventFromMapFeature(event.features?.[0]);
    selectEvent(feature, { moveMap: false });
  });

  map.on('mouseenter', 'event-points', (event) => {
    map.getCanvas().style.cursor = 'pointer';
    const feature = eventFromMapFeature(event.features?.[0]);
    if (!feature) return;
    const content = document.createElement('div');
    const strong = document.createElement('strong');
    const place = document.createElement('span');
    strong.textContent = magnitudeText(feature.properties.mag);
    strong.style.color = getMagnitudeColor(feature.properties.mag);
    place.textContent = feature.properties.place;
    content.append(strong, place);
    hoverPopup
      .setLngLat(
        /** @type {[number, number]} */ (
          feature.geometry.coordinates.slice(0, 2)
        )
      )
      .setDOMContent(content)
      .addTo(map);
  });
  map.on('mouseleave', 'event-points', () => {
    map.getCanvas().style.cursor = '';
    hoverPopup.remove();
  });
}

/**
 * @param {string[]} layerIds
 * @param {boolean} visible
 */
function setLayerVisibility(layerIds, visible) {
  layerIds.forEach((id) => {
    if (map.getLayer(id))
      map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  });
}

function syncLayerVisibilityControls() {
  setLayerVisibility(
    [
      'event-clusters',
      'event-cluster-count',
      'event-points',
      'selected-event-halo',
    ],
    elements['toggle-events'].checked
  );
  setLayerVisibility(['earthquake-heat'], elements['toggle-heat'].checked);
  setLayerVisibility(['tectonic-lines'], elements['toggle-plates'].checked);
}

function stopPlayback() {
  if (state.playbackId) window.clearInterval(state.playbackId);
  state.playbackId = null;
  elements['timeline-play'].classList.remove('is-playing');
  timelinePlayIcon.textContent = '>';
  elements['timeline-play'].setAttribute(
    'aria-label',
    'Play the 30-day earthquake timeline'
  );
}

function startPlayback() {
  if (reducedMotion.matches || !state.allFeatures.length) return;
  if (state.playbackId) {
    stopPlayback();
    return;
  }
  if (state.timelineIndex >= 29) state.timelineIndex = 0;
  elements['timeline-play'].classList.add('is-playing');
  timelinePlayIcon.textContent = '||';
  elements['timeline-play'].setAttribute(
    'aria-label',
    'Pause the 30-day earthquake timeline'
  );
  applyFilters();
  state.playbackId = window.setInterval(() => {
    if (state.timelineIndex >= 29) {
      stopPlayback();
      return;
    }
    state.timelineIndex += 1;
    applyFilters();
  }, 700);
}

function resetFilters() {
  elements['place-search'].value = '';
  elements['magnitude-filter'].value = '0';
  elements['depth-filter'].value = 'all';
  elements['window-filter'].value = '7';
  state.windowDays = 7;
  state.timelineIndex = 29;
  stopPlayback();
  applyFilters();
}

function bindControls() {
  elements['place-search'].addEventListener('input', applyFilters);
  elements['magnitude-filter'].addEventListener('input', applyFilters);
  elements['depth-filter'].addEventListener('change', applyFilters);
  elements['window-filter'].addEventListener('change', () => {
    state.windowDays = Number(elements['window-filter'].value);
    applyFilters();
  });
  elements['timeline-scrubber'].addEventListener('input', () => {
    stopPlayback();
    state.timelineIndex = Number(elements['timeline-scrubber'].value);
    applyFilters();
  });
  elements['timeline-play'].addEventListener('click', startPlayback);
  elements['refresh-data'].addEventListener('click', () => loadData());
  elements['reset-filters'].addEventListener('click', resetFilters);
  elements['focus-strongest'].addEventListener('click', () =>
    selectEvent(selectStrongest(state.filteredFeatures))
  );
  elements['close-detail'].addEventListener('click', () =>
    closeDetail({ restoreFocus: true })
  );
  elements['event-list'].addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button[data-event-id]');
    if (!(button instanceof HTMLButtonElement)) return;
    selectEvent(
      state.filteredFeatures.find(({ id }) => id === button.dataset.eventId)
    );
  });
  elements['panel-toggle'].addEventListener('click', () => {
    const expanded =
      elements['panel-toggle'].getAttribute('aria-expanded') === 'true';
    elements['panel-toggle'].setAttribute('aria-expanded', String(!expanded));
    panelToggleIcon.textContent = expanded ? '+' : '-';
    panelToggleLabel.textContent = expanded
      ? 'Expand atlas panel'
      : 'Collapse atlas panel';
    elements['atlas-panel-body'].hidden = expanded;
    atlasPanel.classList.toggle('is-collapsed', expanded);
  });
  elements['projection-toggle'].addEventListener('click', () => {
    if (!state.mapReady) return;
    const nextIsGlobe = !state.isGlobe;
    try {
      map.setProjection({ type: nextIsGlobe ? 'globe' : 'mercator' });
      state.isGlobe = nextIsGlobe;
      syncProjectionControl();
    } catch (error) {
      console.warn('Unable to switch map projection.', error);
    }
  });
  elements['toggle-events'].addEventListener(
    'change',
    syncLayerVisibilityControls
  );
  elements['toggle-heat'].addEventListener(
    'change',
    syncLayerVisibilityControls
  );
  elements['toggle-plates'].addEventListener(
    'change',
    syncLayerVisibilityControls
  );
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !elements['event-detail'].hidden) {
      closeDetail({ restoreFocus: true });
    }
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) stopPlayback();
    elements['timeline-play'].disabled =
      !state.allFeatures.length || reducedMotion.matches;
  });
}

map.on('load', () => {
  state.mapReady = true;
  state.hasMapError = false;
  elements['earthquake-map'].dataset.ready = 'true';
  try {
    map.setProjection({ type: 'globe' });
  } catch (error) {
    console.warn(
      'Globe projection is unavailable; retaining the default projection.',
      error
    );
    state.isGlobe = false;
  }
  syncProjectionControl();
  addEarthquakeLayers();
  syncLayerVisibilityControls();
  bindMapInteractions();
  applyFilters();
  setMapMessage('');
});

map.on('error', (event) => {
  const sourceId = /** @type {{sourceId?: string}} */ (event).sourceId;
  if (sourceId === 'earthquake-events' || sourceId === 'earthquake-heat')
    return;
  state.hasMapError = true;
  setMapMessage(
    'The basemap reported a service error. Data controls remain available.'
  );
});

map.on('idle', () => {
  if (state.mapReady && !state.hasMapError) setMapMessage('');
});

syncProjectionControl();
renderLegend();
bindControls();
void loadData();
window.setTimeout(() => {
  if (!state.mapReady) {
    setMapMessage(
      'The basemap is taking longer than expected. Observed data and controls remain available.'
    );
  }
}, 8_000);
window.setInterval(() => loadData({ silent: true }), 60_000);
