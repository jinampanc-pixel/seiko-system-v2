const answerAppPrompt=async(page,value)=>{const dialog=page.getByRole('dialog',{name:'Enter Details',exact:true});await dialog.getByRole('textbox',{name:'Value',exact:true}).fill(value);await dialog.getByRole('button',{name:'Continue',exact:true}).click();};
const uiLabel=require("./ui-label.cjs");
const assert = require('node:assert/strict');

module.exports = async ({ page, browser, sqlite, order, seed, navigate, base, ordersApi, session }) => {
  const read = id => JSON.parse(sqlite.prepare('SELECT document_json FROM erp_orders WHERE id = ?').get(id).document_json);
  const second = structuredClone(order); second.orderId = 'second-order'; second.details.orderNo = 'SECOND-002'; second.details.clientName = 'Other School';
  const disposable = structuredClone(order); disposable.orderId = 'delete-order'; disposable.details.orderNo = 'DELETE-003'; disposable.details.clientName = 'Deletion fixture';
  await seed(second); await seed(disposable);
  await page.reload(); await navigate('Orders');
  const row = number => page.locator('.orderRow').filter({ has: page.locator('b', { hasText: new RegExp(`^${number}$`) }) });
  const action = async (number, name) => {
    const target = row(number); const summary = target.locator('summary').first();
    await summary.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (!await target.locator('details').first().evaluate(node => node.open)) await summary.click();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(await target.locator('details').first().evaluate(node => node.open), true, `Menu opens for ${number}`);
    assert.match(await target.locator('.orderMenuContext').innerText(),new RegExp(number));
    assert.ok(await target.locator('.seikoRowActionPanel>button').evaluateAll(buttons=>buttons.every(button=>parseFloat(getComputedStyle(button).fontSize)>=14)), 'Order actions remain readable');
    const bounds = await target.locator('.seikoRowActionPanel').boundingBox(); const viewport = page.viewportSize();
    assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height, `Menu fits viewport for ${number}`);
    const button = target.getByRole('button', { name: uiLabel(name, true), exact: true, includeHidden:true });
    const section = button.locator('xpath=ancestor::details[contains(@class,"orderMenuSection")]');
    if (await section.count() && !await section.evaluate(node => node.open)) {
      await section.locator(':scope > summary').click();
      assert.equal(await target.locator('details').first().evaluate(node => node.open), true, 'Expanding a section preserves the order menu');
    }
    await button.click();
  };
  const firstMenu=row('SMOKE-001').locator('.orderCenterActionMenu');
  await firstMenu.locator(':scope > summary').click();
  await firstMenu.locator('.seikoRowActionPanel').hover();
  assert.equal(await firstMenu.evaluate(el=>el.open),true,'Moving into the action panel keeps it open');
  await firstMenu.evaluate(menu=>{menu.dispatchEvent(new PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:document.body}));menu.open=false;menu.open=true;});
  await firstMenu.locator('.seikoRowActionPanel').hover();await page.waitForTimeout(200);
  assert.equal(await firstMenu.evaluate(el=>el.open),true,'A previous leave timer cannot close a reopened menu');
  await firstMenu.locator('.orderMenuSection > summary').filter({hasText:'Details & Labels'}).click();
  assert.ok(await firstMenu.locator('.orderMenuSection > button').evaluateAll(buttons=>buttons.every(button=>parseFloat(getComputedStyle(button).fontSize)>=14)),'Submenu actions stay readable');
  await page.mouse.move(5,5);await page.waitForFunction(()=>!document.querySelector('.orderCenterActionMenu[open]'));
  const productInfo=row('SMOKE-001').locator('.orderProductMeta');await productInfo.hover();await page.locator('.orderProductHoverCard').waitFor();
  assert.ok(await page.locator('.orderProductHoverCard span').evaluateAll(rows=>rows.every(el=>parseFloat(getComputedStyle(el).fontSize)>=14)));
  await page.mouse.move(5,5);await page.locator('.orderProductHoverCard').waitFor({state:'detached'});
  await productInfo.focus();assert.equal(await page.locator('.orderProductHoverCard').count(),0,'Focus cannot leave a product hover popup stuck open');
  for (const number of ['SMOKE-001', 'SECOND-002', 'DELETE-003']) {
    await row(number).getByLabel(uiLabel(`Status for ${number}`, true), { exact: true }).waitFor({ state: "visible" });
  }
  await page.locator('.orderRowClickable').first().waitFor();
  for (const width of [1860, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const layout = await page.locator('.orderRow').evaluateAll(rows => rows.map(node => {
      const row = node.getBoundingClientRect(); const list = node.closest('.orderList').getBoundingClientRect();
      const readable = parseFloat(getComputedStyle(node.querySelector('.orderCenterInfo > span')).fontSize) >= 15
        && parseFloat(getComputedStyle(node.querySelector('.orderCenterInlineStatus select')).fontSize) >= 12
        && [...node.querySelectorAll('.orderCenterOperationalMeta b')].every(value => parseFloat(getComputedStyle(value).fontSize) >= 12);
      const dot=node.querySelector(".orderCenterActionMenu>summary").getBoundingClientRect(),status=node.querySelector(".orderOperationalFields select").getBoundingClientRect();return { aligned:innerWidth<=720||Math.abs(dot.top-status.top)<=2, height: row.height, readable, contained: [...node.querySelectorAll('.orderCenterInlineStatus, .seikoRowActionMenu > summary')].every(control => {
        const box = control.getBoundingClientRect();
        return box.left >= row.left && box.right <= row.right + 1 && box.top >= row.top && box.bottom <= row.bottom + 1 && box.right <= list.right + 1;
      }) };
    }));
    assert.ok(layout.every(item => item.contained), `Status and menu stay inside their row and list at ${width}px`);
    assert.ok(layout.every(item=>item.aligned),`Action dots align with the tracking controls at ${width}px: ${JSON.stringify(layout)}`);
    assert.ok(layout.every(item => item.readable), `Names, status and metadata remain readable at ${width}px`);
    assert.ok(layout.every(item => item.height < (width > 720 ? 110 : 220)), `Rows stay compact at ${width}px: ${JSON.stringify(layout)}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `No horizontal overflow at ${width}px`);
    if (process.env.ORDER_LAYOUT_SCREENSHOTS && [1860, 390].includes(width)) {
      require('node:fs').mkdirSync(process.env.ORDER_LAYOUT_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: require('node:path').join(process.env.ORDER_LAYOUT_SCREENSHOTS, `order-center-${width}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1365, height: 900 });
  await page.evaluate(draft=>localStorage.setItem('jinam:seiko:order-setup-draft-v1',JSON.stringify(draft)),{...structuredClone(order),orderId:'unrelated-recovery',revisions:[]});
  await action('SMOKE-001', 'Edit Order');
  const cell = page.getByLabel(uiLabel('Contact person / Attn', true),{exact:true});
  await cell.fill('Persisted through Save and Close'); await cell.press('Tab');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('jinam:seiko:order-setup-draft-v1')).orderId),'unrelated-recovery','editing a saved order without revisions does not overwrite another new-order draft');
  await page.getByRole('button', { name: uiLabel('Save Changes', true), exact: true }).first().click();
  await page.locator('.orderSetup').waitFor({state:'detached'});await page.locator('.orderDetailPage').getByRole('button',{name:uiLabel('← Back',true),exact:true}).click();await row('SMOKE-001').waitFor();
  assert.equal(read(order.orderId).details.contactPerson, 'Persisted through Save and Close');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('jinam:seiko:order-setup-draft-v1')).orderId),'unrelated-recovery','saving an existing order retains unrelated draft recovery');await page.evaluate(()=>localStorage.removeItem('jinam:seiko:order-setup-draft-v1'));
  for (const [status, body, message] of [[502, '<html>Gateway unavailable</html>', 'unreadable response (HTTP 502)'], [401, '<html>Sign in</html>', 'sign-in session has expired'], [200, '{}', 'did not confirm the save']]) {
    await page.unroute('**/api/erp/orders');
    await page.route('**/api/erp/orders', async (route, request) => {
      if (JSON.parse(request.postData()).operation === 'upsert') await route.fulfill({ status, contentType: 'text/html', body });
      else {
        const response = await ordersApi.POST(new Request(`${base}/api/erp/orders`, {method:'POST',body:request.postData()}));
        await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
      }
    });
    await action('SMOKE-001', 'Edit Order');
    await cell.fill('Unsaved failure fixture'); await cell.press('Tab');
        await page.getByRole('button', { name: uiLabel('Save Changes', true), exact: true }).first().click();
    await page.getByRole('alert').filter({ hasText: message }).waitFor();
    assert.equal(await cell.inputValue(), 'Unsaved failure fixture');
    assert.equal(await page.locator('.orderSaveConfirmation').count(), 0, 'Failed saves never show success');
    assert.equal(read(order.orderId).details.contactPerson, 'Persisted through Save and Close');
        const leave=()=>page.getByRole('dialog',{name:'Confirm Action',exact:true}).getByRole('button',{name:'Continue',exact:true}).click();await page.getByRole('button', { name: uiLabel('← Back', true), exact: true }).first().click();await leave();
    await row('SMOKE-001').waitFor();
  }
  await page.unroute('**/api/erp/orders');
  await page.route('**/api/erp/orders', async route => {
    const response = await ordersApi.POST(new Request(`${base}/api/erp/orders`, { method: 'POST', body: route.request().postData() }));
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await action('SMOKE-001', 'Edit Order');
  assert.equal(await cell.inputValue(), 'Persisted through Save and Close');
  await page.reload(); await navigate('Orders'); await action('SMOKE-001', 'Edit Order');
  assert.equal(await cell.inputValue(), 'Persisted through Save and Close');

  // A failed shared write must keep the draft open and must never claim a save.
  await cell.fill('Unsaved failure fixture'); await cell.press('Tab');
  await page.route('**/api/erp/orders', async (route, request) => {
    if (JSON.parse(request.postData()).operation === 'upsert') await route.fulfill({ status: 503, json: { ok: false, code: 'ERP_STORAGE_ERROR', message: 'Simulated shared save failure' } });
    else await route.fallback();
  });
  await page.getByRole('button', { name: uiLabel('Save Changes', true), exact: true }).first().click();
  await page.getByRole('alert').filter({ hasText: 'Simulated shared save failure' }).waitFor();
  assert.equal(await cell.inputValue(), 'Unsaved failure fixture');
    assert.equal(await page.locator('.orderSaveConfirmation').count(), 0, 'Failed saves never show success');
  assert.equal(read(order.orderId).details.contactPerson, 'Persisted through Save and Close');
  await page.unroute('**/api/erp/orders');
  await page.route('**/api/erp/orders', async route => {
    const response = await ordersApi.POST(new Request(`${base}/api/erp/orders`, { method: 'POST', body: route.request().postData() }));
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await page.getByRole('button', { name: uiLabel('Save Changes', true), exact: true }).first().click();
  await page.locator('.orderSetup').waitFor({state:'detached'});await page.locator('.orderDetailPage').getByRole('button',{name:uiLabel('← Back',true),exact:true}).click();await row('SMOKE-001').waitFor();
  assert.equal(read(order.orderId).details.contactPerson, 'Unsaved failure fixture');
  await page.reload();
  const homeRow = page.locator('.homeOrderOperationalRow').filter({ hasText: 'SECOND-002' });
  await homeRow.locator('select').selectOption('Completed');
  await page.waitForFunction(()=>document.querySelector('[aria-label="Status for SECOND-002"]')?.disabled===false);
  assert.equal(read(second.orderId).status,second.status,'Optional tracking does not alter business eligibility');
  assert.equal(await page.locator('.seikoMetricCard').count(),0);assert.equal(await homeRow.locator('select').inputValue(),'Completed');
  assert.equal(await page.locator('.homeOrderOperationalRow').filter({ hasText: 'SMOKE-001' }).isVisible(), true);
  await navigate('Orders');
  await action('SMOKE-001', 'Record payment');
  const payment = page.getByRole('dialog', { name: uiLabel('Record payment · SMOKE-001', true), exact: true });
  await payment.getByLabel(uiLabel('Amount received ₹', true), { exact: true }).fill('25');
  await payment.getByRole('button', { name: uiLabel('Save and print', true), exact: true }).click();
  const receipt = page.frameLocator('iframe[title="Billing print preview" i]');
  await receipt.getByText(uiLabel('Against order', false), { exact: false }).first().waitFor();
  assert.match(await receipt.locator('body').innerText(), /SMOKE-001/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM seiko_billing_payments WHERE json_extract(data,'$.orderId') = ?").get(order.orderId).n, 2);
  await page.getByRole('button', { name: uiLabel('Close', true), exact: true }).click();
  await page.getByLabel(uiLabel('SEIKO billing', false)).getByRole('button', { name: uiLabel('← Back', true), exact: true }).click(); await page.locator('.orderCenterHead').waitFor(); await navigate('Orders');
  await action('SECOND-002', 'Record payment');
  const otherPayment = page.getByRole('dialog', { name: uiLabel('Record payment · SECOND-002', true), exact: true });
  await otherPayment.getByLabel(uiLabel('Amount received ₹', true), { exact: true }).fill('15');
  await otherPayment.getByRole('button', { name: uiLabel('Save and print', true), exact: true }).click();
  await receipt.getByText(uiLabel('Against order', false), { exact: false }).first().waitFor();
  await page.getByRole('button', { name: uiLabel('Close', true), exact: true }).click();
  await page.getByLabel(uiLabel('SEIKO billing', false)).getByRole('button', { name: uiLabel('← Back', true), exact: true }).click(); await page.locator('.orderCenterHead').waitFor(); await navigate('Orders');
  await action('SMOKE-001', 'Payments & Receipts');
  const history = page.getByRole('region', { name: uiLabel('Payment history', false) });
  await history.getByRole('button').first().waitFor();
  assert.match(await history.innerText(), /Smoke School/i); assert.doesNotMatch(await history.innerText(), /Other School|SECOND-002/i);
  assert.equal(await history.getByRole('button').count(), 2);
  await page.getByLabel(uiLabel('SEIKO billing', false)).getByRole('button', { name: uiLabel('← Back', true), exact: true }).click(); await page.locator('.orderCenterHead').waitFor(); await navigate('Orders');
  for (const [name, title] of [['Create invoice', 'New invoice'], ['Create delivery challan', 'New delivery challan'], ['Create quotation', 'New quotation']]) {
    await action('SMOKE-001', name);
    const editor = page.getByRole('dialog', { name: uiLabel(title, true), exact: true });
    assert.equal(await editor.getByLabel(uiLabel('Bill source', true), { exact: true }).inputValue(), order.orderId);
    assert.equal(await editor.getByLabel(uiLabel('Client name *', true), { exact: true }).inputValue(), 'Smoke School');
    await editor.getByRole('button', { name: uiLabel('Cancel', true), exact: true }).click();
    await page.getByLabel(uiLabel('SEIKO billing', false)).getByRole('button', { name: uiLabel('← Back', true), exact: true }).click(); await page.locator('.orderCenterHead').waitFor(); await navigate('Orders');
  }
  const previousUrl=page.url();await action('SMOKE-001', 'Create labels');
  const labelDialog=page.getByRole('dialog',{name:uiLabel('Label workspace', true),exact:true});await labelDialog.getByRole('heading',{name:uiLabel('Create labels', true),exact:true}).waitFor();
  assert.equal(await labelDialog.locator('.labelCreateOrderChoice select').first().inputValue(),order.orderId);assert.equal(page.url(),previousUrl);
  await labelDialog.getByRole('button',{name:uiLabel('Close label workspace', true),exact:true}).click();await labelDialog.waitFor({state:'detached'});
  await action('SMOKE-001', 'Edit Order');
  await page.locator('.orderSetup').waitFor();
  await page.reload(); await navigate('Orders');
  await page.route('**/api/erp/orders', async (route, request) => {
    if (JSON.parse(request.postData()).operation === 'archive') await route.fulfill({ status: 503, json: { ok: false, code: 'ERP_STORAGE_ERROR', message: 'Simulated archive failure' } });
    else await route.fallback();
  });
  await action('SMOKE-001', 'Archive order');
  await page.getByRole('alert').filter({ hasText: 'Simulated archive failure' }).waitFor();
  assert.equal(read(order.orderId).archived, false); assert.equal(await row('SMOKE-001').isVisible(), true);
  await page.unroute('**/api/erp/orders');
  await page.route('**/api/erp/orders', async route => {
    const response = await ordersApi.POST(new Request(`${base}/api/erp/orders`, { method: 'POST', body: route.request().postData() }));
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await action('SMOKE-001', 'Archive order'); await row('SMOKE-001').waitFor({ state: 'detached' });
  assert.equal(read(order.orderId).archived, true);
  await page.reload(); await navigate('Orders'); assert.equal(await row('SMOKE-001').count(), 0);
  try { await require('./open-order-filters.cjs')(page);await page.getByLabel('Filter Order List',{exact:true}).selectOption('archived'); } catch(error) { require('node:fs').writeFileSync('work/archive-filter-failure.html',await page.content()); console.log(await page.locator('.orderTools').innerText(),await page.locator('.orderDetailFilters').innerText()); throw error; }
  await action('SMOKE-001', 'Restore order');
  assert.equal(read(order.orderId).archived, false);
  await page.reload(); await navigate('Orders');
  await page.setViewportSize({ width: 900, height: 500 });
  await action('SMOKE-001', 'Delete order');await answerAppPrompt(page,'SMOKE-001');
  await page.getByRole('alert').filter({ hasText: 'financial documents or payments' }).waitFor();
  assert.equal(read(order.orderId).deletedAt, undefined);
  await action('DELETE-003', 'Delete order');await answerAppPrompt(page,'wrong-number');
  await page.getByRole('alert').filter({ hasText: 'exact order number' }).waitFor();
  await action('DELETE-003', 'Delete order');await answerAppPrompt(page,'DELETE-003');
  await row('DELETE-003').waitFor({ state: 'detached' });
  assert.ok(read(disposable.orderId).deletedAt);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM erp_audit_events WHERE entity_id = ? AND json_extract(snapshot_json,'$.deletedAt') IS NOT NULL").get(disposable.orderId).n, 1);
  await page.reload(); await navigate('Orders'); assert.equal(await row('DELETE-003').count(), 0);

  // A fresh signed-in browser has no local safety copy and reads the same D1 handler.
  const context = await browser.newContext(); const fresh = await context.newPage();
  const adminSession = structuredClone(session); adminSession.businesses[0].role = 'admin';
  await fresh.route('**/api/erp/session', route => route.fulfill({ json: { ok: true, data: adminSession } }));
  await fresh.route('**/api/seiko', route => route.fulfill({ json: { ok: true, data: adminSession } }));
  await fresh.route('**/api/erp/orders', async route => {
    const response = await ordersApi.POST(new Request(`${base}/api/erp/orders`, { method: 'POST', body: route.request().postData() }));
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await fresh.goto(`${base}/tests/packing-browser/smoke.html`);
  await fresh.getByRole('button', { name: uiLabel('Open menu', true), exact: true }).click();
  await fresh.getByRole('navigation', { name: uiLabel('Modules', false) }).getByRole('button', { name: uiLabel(/Orders$/, false) }).click();
  await fresh.locator('.orderRow').filter({ hasText: 'SMOKE-001' }).waitFor();
  assert.equal(await fresh.locator('.orderRow').filter({ hasText: 'DELETE-003' }).count(), 0);
  await fresh.locator('.orderRow').filter({ hasText: 'SMOKE-001' }).locator('.seikoRowActionMenu > summary').click();
  assert.equal(await fresh.getByRole('button', { name: uiLabel('Delete order', true), exact: true }).count(), 0);
  await context.close();
  console.log('PASS: shared setup save/reopen/reload, failed save keeps draft, Home status stays Active, visible statuses, scoped payments/receipts/document drafts/setup, archive/restore, confirmed protected deletion, audit tombstone, fresh browser.');
};
