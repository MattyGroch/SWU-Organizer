import { expect, test } from '@playwright/test';

/**
 * A full-bleed band that overshoots the page padding by even a few pixels lets the whole
 * app slide sideways on a phone. Every tab must be exactly as wide as the screen.
 */
const PAGES = [
  '/inventory/SOR/list',
  '/inventory/SOR/binder',
  '/inventory/bulk',
  '/decks',
  '/intake',
  '/scan',
];

for (const path of PAGES) {
  test(`${path} does not scroll sideways`, async ({ page }) => {
    await page.goto(path);
    await page.locator('main').waitFor();
    await page.waitForTimeout(500);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBe(clientWidth);
  });
}

/**
 * The pages above are checked empty. The bulk box is a table, and with real rows it was
 * wider than the phone (it scrolled inside its own frame, so the page check above passed).
 */
test('/inventory/bulk with cards in the box fits the screen', async ({ page }) => {
  await page.goto('/inventory/bulk');
  await page.locator('main').waitFor();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('swu-organizer');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('owned', 'readwrite');
          const row = (base: number, num: string) => ({
            id: `SOR:${num}`,
            setKey: 'SOR',
            base,
            num,
            variant: 'normal',
            count: 5,
            bulk: 2,
            updatedAt: Date.now(),
          });
          tx.objectStore('owned').put(row(1, '001'));
          tx.objectStore('owned').put(row(2, '002'));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  await page.locator('table').waitFor();
  const { tableWidth, frameWidth } = await page.evaluate(() => {
    const table = document.querySelector('table')!;
    return { tableWidth: table.scrollWidth, frameWidth: table.parentElement!.clientWidth };
  });
  expect(tableWidth).toBeLessThanOrEqual(frameWidth);
});
