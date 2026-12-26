import { expect, test } from '@playwright/test';

import { openAtlas } from '../support/atlas-page.mjs';

test('selecting a fixture event opens its observed-event detail', async ({
  page,
}) => {
  const browser = await openAtlas(page);

  await page
    .locator('#event-list button', { hasText: 'Browser Fixture Ridge' })
    .click();

  const detail = page.locator('#event-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByText('USGS observed event')).toBeVisible();
  await expect(page.locator('#event-detail-title')).toHaveText(
    'Browser Fixture Ridge'
  );
  await expect(page.locator('#detail-magnitude')).toHaveText('M6.4');
  await expect(page.locator('#detail-depth')).toHaveText('18.4 km');
  await expect(page.locator('#detail-source')).toHaveAttribute(
    'href',
    'https://earthquake.usgs.gov/earthquakes/eventpage/test-fixture-ridge'
  );
  browser.assertClean();
});

test('refreshing an open event replaces stale details for the same USGS id', async ({
  page,
}) => {
  const browser = await openAtlas(page, {
    liveFeed: 'revised-on-refresh',
  });

  await page
    .locator('#event-list button', { hasText: 'Browser Fixture Ridge' })
    .click();
  await expect(page.locator('#event-detail-title')).toHaveText(
    'Browser Fixture Ridge'
  );

  await page.locator('#refresh-data').click();

  await expect(page.locator('#event-detail-title')).toHaveText(
    'Revised Browser Fixture Ridge'
  );
  await expect(page.locator('#detail-magnitude')).toHaveText('M6.7');
  await expect(page.locator('#detail-felt')).toHaveText('84');
  expect(browser.liveRequestCount).toBe(2);
  browser.assertClean();
});

test('a filter with no matching observations renders an explicit empty state', async ({
  page,
}) => {
  const browser = await openAtlas(page);

  await page.locator('#place-search').fill('No fixture has this place');

  await expect(page.locator('#result-count')).toHaveText('0 results');
  await expect(page.locator('#summary-count')).toHaveText('0');
  await expect(page.locator('#event-list')).toHaveText(
    'No observed events match this exact window.'
  );
  await expect(page.locator('#focus-strongest')).toBeDisabled();
  browser.assertClean();
});

test('the timeline scrubber responds to keyboard navigation', async ({
  page,
}) => {
  const browser = await openAtlas(page);
  const scrubber = page.locator('#timeline-scrubber');

  await expect(scrubber).toBeEnabled();
  await expect(scrubber).toHaveValue('29');
  await scrubber.focus();
  await scrubber.press('Home');

  await expect(scrubber).toHaveValue('0');
  await expect(page.locator('#timeline-date')).toHaveText('Fri, Jul 17, 2026');
  await expect(page.locator('#event-list')).toContainText(
    'Keyboard Fixture Coast'
  );

  await scrubber.press('ArrowRight');
  await expect(scrubber).toHaveValue('1');
  await expect(page.locator('#timeline-date')).toHaveText('Sat, Jul 18, 2026');
  browser.assertClean();
});

test('a failed live request exposes the committed fallback as fallback mode', async ({
  page,
}) => {
  const browser = await openAtlas(page, { liveFeed: 'unavailable' });

  await expect(page.locator('#feed-state')).toHaveAttribute(
    'data-tone',
    'fallback'
  );
  await expect(page.locator('#feed-label')).toHaveText('Fallback snapshot');
  await expect(page.locator('#feed-detail')).toContainText(
    'Significant events only | retrieved'
  );
  await expect(page.locator('#panel-notice')).toHaveText(
    'The live monthly feed is unavailable. The map is showing a narrower, committed snapshot of significant events only.'
  );
  await expect(page.locator('.source-dock')).toContainText('Observed data');
  browser.assertClean();
});

test('loads the bundled MapLibre worker and selects a rendered map point on hover and click', async ({
  page,
}) => {
  const browser = await openAtlas(page);

  expect(browser.workerUrls.length).toBeGreaterThan(0);
  for (const workerUrl of browser.workerUrls) {
    expect(workerUrl).toMatch(/\/maplibre-gl-worker\.[a-f0-9]+\.mjs$/);
  }

  await page.locator('#focus-strongest').click();
  await expect(page.locator('#event-detail')).toBeVisible();
  await expect(
    page.locator('#event-list button[aria-current="true"]')
  ).toContainText('Browser Fixture Ridge');

  await page.keyboard.press('Escape');
  await expect(page.locator('#event-detail')).toBeHidden();

  const canvasBox = await page.locator('#earthquake-map canvas').boundingBox();
  expect(canvasBox).not.toBeNull();
  if (!canvasBox) return;
  const centerX = canvasBox.x + canvasBox.width / 2;
  const centerY = canvasBox.y + canvasBox.height / 2;

  await page.mouse.move(centerX, centerY);
  await expect(page.locator('.event-hover-popup')).toContainText(
    'Browser Fixture Ridge'
  );
  await page.mouse.click(centerX, centerY);

  await expect(page.locator('#event-detail')).toBeVisible();
  await expect(page.locator('#event-detail-title')).toHaveText(
    'Browser Fixture Ridge'
  );
  await expect(page.locator('.event-hover-popup')).toHaveCount(0);
  browser.assertClean();
});

test('toggles map layers, projection, and 24-hour window cleanly', async ({
  page,
}) => {
  const browser = await openAtlas(page);

  await page.locator('#window-filter').selectOption('1');
  await expect(page.locator('#filter-summary')).toHaveText(
    'M0+ | all depths | 1 day'
  );
  await expect(page.locator('#timeline-window')).toHaveText('1-day window');

  const projectionToggle = page.locator('#projection-toggle');
  await expect(projectionToggle).toBeEnabled();
  await expect(projectionToggle).toHaveText('Mercator');
  await projectionToggle.click();
  await expect(projectionToggle).toHaveText('Globe');

  for (const selector of ['#toggle-events', '#toggle-heat', '#toggle-plates']) {
    await page.locator(selector).uncheck();
    await expect(page.locator(selector)).not.toBeChecked();
    await page.locator(selector).check();
    await expect(page.locator(selector)).toBeChecked();
  }

  browser.assertClean();
});

test('keeps controls safe when the basemap fails or both feeds are unavailable', async ({
  page,
}) => {
  const basemapFailure = await openAtlas(page, { basemap: 'unavailable' });

  await expect(page.locator('#map-message')).toBeVisible();
  await expect(page.locator('#map-message')).toContainText(
    'The basemap reported a service error.'
  );
  await expect(page.locator('#projection-toggle')).toBeDisabled();
  await expect(page.locator('#summary-count')).toHaveText('2');
  basemapFailure.assertClean();

  const totalFailure = await openAtlas(page, {
    liveFeed: 'unavailable',
    fallback: 'unavailable',
  });
  await expect(page.locator('#feed-state')).toHaveAttribute(
    'data-tone',
    'error'
  );
  await expect(page.locator('#feed-label')).toHaveText(
    'Earthquake data unavailable'
  );
  await expect(page.locator('#timeline-date')).toHaveText('Not available');
  await expect(page.locator('#timeline-start')).toHaveText('Not available');
  await expect(page.locator('#timeline-end')).toHaveText('Not available');
  await expect(page.locator('#timeline-scrubber')).toBeDisabled();
  totalFailure.assertClean();
});

test('disables navigation on events with untrusted source URLs', async ({
  page,
}) => {
  const generated = Date.UTC(2026, 7, 15, 12, 0, 0);
  const customLivePayload = JSON.stringify({
    type: 'FeatureCollection',
    metadata: { generated, title: 'Custom untrusted-link fixture' },
    features: [
      {
        type: 'Feature',
        id: 'test-untrusted-link',
        geometry: { type: 'Point', coordinates: [-120.5, 36.2, 12.1] },
        properties: {
          mag: 5.4,
          place: 'Untrusted Link Basin',
          time: generated,
          updated: generated,
          felt: null,
          sig: 400,
          alert: null,
          tsunami: 0,
          status: 'reviewed',
          magType: 'mw',
          title: 'M 5.4 - Untrusted Link Basin',
          url: 'https://example.invalid/phishing',
        },
      },
    ],
  });

  const browser = await openAtlas(page, {
    liveFeed: 'custom',
    customLivePayload,
  });
  await page.locator('#focus-strongest').click();
  const link = page.locator('#detail-source');
  await expect(link).toHaveAttribute('aria-disabled', 'true');
  await expect(link).not.toHaveAttribute('href', /.+/);
  await expect(link).toHaveText('USGS event link unavailable');
  browser.assertClean();
});

/** @param {import('@playwright/test').Page} targetPage */
async function assertNoOverlaps(targetPage) {
  const layout = await targetPage.evaluate(() => {
    /** @type {Array<[string, string]>} */
    const selectors = [
      ['atlas-panel', '.atlas-panel'],
      ['layer-panel', '.layer-panel'],
      ['event-detail', '.event-detail'],
      ['time-instrument', '.time-instrument'],
      ['source-dock', '.source-dock'],
      ['map-message', '.map-message'],
      ['map-controls', '.maplibregl-ctrl-top-right'],
    ];
    /** @type {Array<{name: string, top: number, right: number, bottom: number, left: number}>} */
    const visible = [];
    for (const [name, selector] of selectors) {
      const el = document.querySelector(selector);
      if (!el || el.hasAttribute('hidden')) continue;
      if (getComputedStyle(el).display === 'none') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      visible.push({
        name,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
      });
    }
    /** @type {string[]} */
    const overlaps = [];
    for (let i = 0; i < visible.length; i += 1) {
      for (let j = i + 1; j < visible.length; j += 1) {
        const first = visible[i];
        const second = visible[j];
        if (!first || !second) continue;
        const x =
          Math.min(first.right, second.right) -
          Math.max(first.left, second.left);
        const y =
          Math.min(first.bottom, second.bottom) -
          Math.max(first.top, second.top);
        if (x > 1 && y > 1) {
          overlaps.push(
            `${first.name} <-> ${second.name} (${Math.round(x)}x${Math.round(y)})`
          );
        }
      }
    }
    return {
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      overlaps,
    };
  });
  expect(layout.overflowX, 'horizontal overflow').toBe(false);
  expect(layout.overlaps, 'overlapping panels').toEqual([]);
}

test('keeps floating panels non-overlapping on desktop and laptop viewports', async ({
  page,
}) => {
  test.slow();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 861, height: 700 },
  ]) {
    await page.setViewportSize(viewport);
    const browser = await openAtlas(page);
    await assertNoOverlaps(page);
    await page.locator('#focus-strongest').click();
    await expect(page.locator('#event-detail')).toBeVisible();
    await assertNoOverlaps(page);
    await page.locator('#panel-toggle').click();
    await assertNoOverlaps(page);
    browser.assertClean();
  }
});

test('keeps floating panels non-overlapping on tablet and mobile viewports', async ({
  page,
}) => {
  test.slow();
  for (const viewport of [
    { width: 800, height: 900 },
    { width: 390, height: 844 },
    { width: 390, height: 667 },
  ]) {
    await page.setViewportSize(viewport);
    const browser = await openAtlas(page);
    await assertNoOverlaps(page);
    await page.locator('#focus-strongest').click();
    await expect(page.locator('#event-detail')).toBeVisible();
    await assertNoOverlaps(page);
    await page.locator('#panel-toggle').click();
    await assertNoOverlaps(page);
    browser.assertClean();
  }
});

test('keeps basemap error banner non-overlapping across intermediate and mobile viewports', async ({
  page,
}) => {
  test.slow();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1200, height: 768 },
    { width: 1120, height: 768 },
    { width: 1024, height: 768 },
    { width: 861, height: 700 },
    { width: 800, height: 900 },
    { width: 390, height: 844 },
    { width: 390, height: 667 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    const browser = await openAtlas(page, { basemap: 'unavailable' });
    await expect(page.locator('#map-message')).toBeVisible();
    await assertNoOverlaps(page);
    await page.locator('#focus-strongest').click();
    await expect(page.locator('#event-detail')).toBeVisible();
    if (viewport.width >= 861) {
      await expect(page.locator('#map-message')).toBeVisible();
    } else {
      await expect(page.locator('#map-message')).toBeHidden();
    }
    await assertNoOverlaps(page);
    await page.locator('#panel-toggle').click();
    await assertNoOverlaps(page);
    await page.locator('#close-detail').click();
    await expect(page.locator('#map-message')).toBeVisible();
    await assertNoOverlaps(page);
    browser.assertClean();
  }
});

test('expanding a clustered map point zooms in without uncaught errors', async ({
  page,
}) => {
  const generated = Date.UTC(2026, 7, 15, 12, 0, 0);
  const clusteredPayload = JSON.stringify({
    type: 'FeatureCollection',
    metadata: { generated, title: 'Cluster fixture' },
    features: [
      {
        type: 'Feature',
        id: 'cluster-alpha',
        geometry: { type: 'Point', coordinates: [12.0, 18.0, 14.0] },
        properties: {
          mag: 5.8,
          place: 'Cluster Fixture Alpha',
          time: generated,
          updated: generated,
          felt: 10,
          sig: 510,
          alert: null,
          tsunami: 0,
          status: 'reviewed',
          magType: 'mw',
          title: 'M 5.8 - Cluster Fixture Alpha',
          url: 'https://earthquake.usgs.gov/earthquakes/eventpage/cluster-alpha',
        },
      },
      {
        type: 'Feature',
        id: 'cluster-beta',
        geometry: { type: 'Point', coordinates: [12.2, 18.1, 22.0] },
        properties: {
          mag: 4.9,
          place: 'Cluster Fixture Beta',
          time: generated - 3_600_000,
          updated: generated,
          felt: 2,
          sig: 370,
          alert: null,
          tsunami: 0,
          status: 'reviewed',
          magType: 'mb',
          title: 'M 4.9 - Cluster Fixture Beta',
          url: 'https://earthquake.usgs.gov/earthquakes/eventpage/cluster-beta',
        },
      },
    ],
  });

  const browser = await openAtlas(page, {
    liveFeed: 'custom',
    customLivePayload: clusteredPayload,
  });

  const canvas = page.locator('#earthquake-map canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;

  await expect(async () => {
    await page.mouse.move(centerX, centerY);
    const cursor = await canvas.evaluate((el) => el.style.cursor);
    expect(cursor).toBe('pointer');
  }).toPass({ timeout: 5_000 });

  await page.mouse.click(centerX, centerY);
  await expect(page.locator('#event-detail')).toBeHidden();
  browser.assertClean();
});
