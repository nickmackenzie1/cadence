// Diagrams (user, 2026-12-01: ZenNotes' diagram handling, "1-3"): a client's timeline and map, the week in Insights,
// formatted notes with ```mermaid blocks, the zoom / fit / Expand box, and theme colours.
import { test, expect } from '@playwright/test';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const freePort = () => new Promise(r => { const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
let server, dir, B;
test.beforeAll(async () => {
  const PORT = await freePort(); dir = mkdtempSync(join(tmpdir(), 'cadence-dg-')); B = `http://localhost:${PORT}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dir }, stdio: 'ignore' });
  for (let i = 0; i < 150; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await new Promise(r => setTimeout(r, 100)); }
});
test.afterAll(() => { server && server.kill(); rmSync(dir, { recursive: true, force: true }); });

async function seed(page) {
  await page.goto(B + '/'); await expect(page.locator('#sync')).toBeVisible({ timeout: 10000 });
  return page.evaluate(() => {
    Cadence.registerPlugin({ id: 'test-hook', name: 'test', setup(api) { window.T = api; } });
    const T = window.T, k = n => { const d = new Date(Date.now() + n * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const c = T.clients.add('Northwind: Site rebuild');
    T.tasks.add({ title: 'Wireframes for the shop: v2', clientId: c.id, dueDate: k(2), createdAt: Date.now() - 6 * 864e5 });
    T.tasks.add({ title: 'Send the content brief', clientId: c.id, dueDate: k(9), createdAt: Date.now() - 2 * 864e5 });
    T.tasks.add({ title: 'Logo files (SVG)', clientId: c.id, owner: 'client', dueDate: k(4), createdAt: Date.now() - 3 * 864e5 });
    T.tasks.add({ title: 'Kick-off notes', clientId: c.id, dueDate: k(-3), createdAt: Date.now() - 8 * 864e5, done: true, doneAt: Date.now() - 4 * 864e5 });
    T.tasks.add({ title: 'Something with no date', clientId: c.id });
    T.tasks.add({ title: 'Dentist', dueDate: k(1) });
    T.ui.refresh();
    return c.id;
  });
}

test('a client\'s timeline and map, opened large, with zoom and fit', async ({ page }) => {
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  const cid = await seed(page);
  await page.evaluate(id => { location.hash = 'client-' + id; }, cid);
  await page.locator('[data-act=client-action]', { hasText: 'Timeline' }).click();
  const m = page.locator('#modal.dg-modal');
  await expect(m.locator('.dg-pan > svg')).toBeVisible({ timeout: 20000 });
  await expect(m.locator('.dg-pan > svg')).toContainText('Wireframes for the shop v2');   // ":" taken out: it means something to Mermaid
  await expect(m.locator('.dg-pan > svg')).toContainText('Logo files SVG');
  await expect(m.locator('.dg-pan > svg')).not.toContainText('Something with no date');
  await page.screenshot({ path: test.info().outputPath('timeline.png') });
  const zoom = () => m.locator('.dg-z').textContent();
  const before = await zoom(); await m.locator('[data-dg=in]').click(); expect(await zoom()).not.toBe(before);
  await m.locator('[data-dg=fit]').click(); expect(await zoom()).toBe(before);   // fit goes back
  await page.keyboard.press('Escape');
  await page.locator('[data-act=client-action]', { hasText: 'Map' }).click();
  await expect(m.locator('.dg-pan > svg')).toContainText('Waiting on them', { timeout: 20000 });
  await expect(m.locator('.dg-pan > svg')).toContainText('Northwind');
  await page.screenshot({ path: test.info().outputPath('map.png') });
  expect(errs).toEqual([]);
});

test('Insights → Diagrams: the week, and a picked client', async ({ page }) => {
  await seed(page);
  await page.evaluate(() => { location.hash = 'view-diagrams'; });
  const wk = page.locator('.dg-week');
  await expect(wk.locator('.dg-pan > svg')).toContainText('Tomorrow', { timeout: 20000 });
  await expect(wk.locator('.dg-pan > svg')).toContainText('Dentist');
  await expect(page.locator('.dg-one .dg-pan > svg')).toBeVisible({ timeout: 20000 });
  await page.screenshot({ path: test.info().outputPath('insights.png'), fullPage: true });
  // the Expand button opens the same diagram large
  await wk.locator('[data-dg=big]').click();
  await expect(page.locator('#modal.dg-modal .dg-pan > svg')).toContainText('Dentist');
});

test('notes: formatting, a ```mermaid block drawn, and the colours follow the theme', async ({ page }) => {
  await seed(page);
  const id = await page.evaluate(() => window.T.tasks.add({ title: 'Plan the launch', notes: '## Steps\n- **Draft** the post\n- Check [the brief](https://example.com)\n\n```mermaid\nflowchart LR\n  A[Draft] --> B[Review] --> C[Publish]\n```\n' }).id);
  await page.evaluate(() => { location.hash = 'inbox'; window.T.ui.refresh(); });
  await page.evaluate(i => window.T.ui.openTask ? window.T.ui.openTask(i) : document.querySelector(`[data-id="${i}"]`).click(), id);
  const pv = page.locator('.task.open .dg-pv');
  await expect(pv.locator('b')).toHaveText('Draft');
  await expect(pv.locator('a')).toHaveAttribute('href', 'https://example.com');
  await expect(pv.locator('.dg-pan > svg')).toContainText('Publish', { timeout: 20000 });
  const fill = () => pv.locator('.dg-pan > svg .node rect, .dg-pan > svg .node path, .dg-pan > svg .node polygon').first().evaluate(e => getComputedStyle(e).fill);
  const a = await fill();
  await page.evaluate(() => window.CadenceThemes.apply('dune'));
  await expect.poll(fill, { timeout: 15000 }).not.toBe(a);
  await page.screenshot({ path: test.info().outputPath('notes.png') });
});
