import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { collectSite } from '../collector/collect.mjs';

test('при таймауте навигации GAC сохраняет цену из карточки того же дилера', async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined});
  const html = '<div class="model-desc"><div class="model-name">S7</div><div class="model-price">от 5 399 000 ₽</div></div>';
  try {
    const offline = {newContext: async options => {
      const context = await browser.newContext(options);
      await context.route('**/*', route => route.abort('timedout'));
      const request = {get: async url => {
        assert.equal(new URL(url).hostname, 'sale.gac-autoimport.ru');
        return {ok: () => true, status: () => 200, headers: () => ({'content-type': 'text/html'}),
          text: async () => html, dispose: async () => {}};
      }};
      return {request, newPage: () => context.newPage(), close: () => context.close()};
    }};
    const report = await collectSite(offline, {id: 27, site: 'sale.gac-autoimport.ru', brand: 'GAC'});
    assert.equal(report.status, 'needs_check');
    assert.deepEqual(report.models.map(row => [row.model, row.price, row.max_benefit]), [['S7', 5399000, '-']]);
  } finally { await browser.close(); }
});
