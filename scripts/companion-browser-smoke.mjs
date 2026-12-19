// Run from the repository root with both projects installed and Chrome available.
import { chromium, expect } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';

const root = path.resolve('companion');
const bundle = await build({
  root, configFile: false, logLevel: 'error',
  resolve: { alias: { '@': root } },
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { write: false, rollupOptions: { input: 'fixture', output: { format: 'iife' } } },
  plugins: [{
    name: 'capture-fixture',
    resolveId: id => id === 'fixture' ? path.join(root, 'fixture.tsx') : null,
    load: id => id === path.join(root, 'fixture.tsx') ? `
      import { createRoot } from 'react-dom/client';
      import { MobileCaptureApp } from './app/components/MobileCaptureApp';
      const app = createRoot(document.querySelector('main'));
      window.switchOwner = owner => app.render(
        <MobileCaptureApp displayName="Test" draftOwner={owner} companionVersion="test" signOutPath={null} />
      );
      window.switchOwner('fixture');` : null,
  }],
});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const request = route.request();
    if (request.method() !== 'GET') errors.push(request.method());
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main><script src="/fixture.js"></script>' });
    if (pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.output[0].code });
    if (pathname === '/api/turnovers') return route.fulfill({ json: {
      supported: true, generatedAt: '2020-01-01T00:00:00Z',
      leases: [{ id: 'lease', propertyName: 'Fixture', unit: 'A' }],
      records: [{ leaseId: 'lease', revision: 1, checklist: null }],
    } });
    return route.fulfill({ json: { snapshot: null, overview: { retentionDays: 0 }, submissions: [], mileageEntries: [], properties: [] } });
  });
  const click = name => page.getByRole('button', { name, exact: typeof name === 'string' }).click();
  await page.goto('https://fixture.invalid/');
  await click('Capture');
  const note = page.locator('textarea:visible').first();
  await note.fill('Receipt draft');
  await click(/^Maintenance/);
  await note.fill('Maintenance draft');
  await click(/^Receipt/);
  await expect(note).toHaveValue('Receipt draft');
  await page.reload();
  await click('Capture');
  await expect(note).toHaveValue('Receipt draft');
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'fixture.png', mimeType: 'image/png', buffer: await page.screenshot(),
  });
  await click('Review capture');
  const preview = page.getByAltText('Preview of page 1');
  await expect.poll(() => preview.evaluate(image => image.naturalWidth)).toBe(390);
  const src = await preview.getAttribute('src');
  await click('Back to edit');
  await expect(preview).toHaveCount(0);
  await expect.poll(() => page.evaluate(url => fetch(url).then(() => true, () => false), src)).toBe(false);
  await click('Turnover');
  await expect(page.getByText(/lease list is over a day old/)).toBeVisible();
  const lease = page.getByLabel('Turnover lease');
  await lease.selectOption('lease');
  await click('Start turnover checklist');
  const readiness = page.getByLabel('Turnover readiness');
  await readiness.selectOption('preparing');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('rental-companion:turnover:v1:fixture:lease'))).toContain('preparing');
  await page.reload();
  await click('Turnover');
  await lease.selectOption('lease');
  await expect(readiness).toHaveValue('preparing');
  await page.evaluate(() => window.switchOwner('second'));
  await expect(lease).not.toBeVisible();
  await click('Capture');
  await expect(note).toHaveValue('');
  await expect(await page.evaluate(() => localStorage.getItem('rental-companion:turnover:v1:second:lease'))).toBeNull();
  await page.evaluate(() => window.switchOwner('fixture'));
  await expect(note).not.toBeVisible();
  await click('Capture');
  await expect(note).toHaveValue('Receipt draft');
  await expect(errors).toEqual([]);
  console.log('Capture drafts, photo preview cleanup and turnover recovery passed.');
} finally {
  await browser.close();
}
