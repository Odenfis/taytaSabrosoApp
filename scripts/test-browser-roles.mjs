import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { io } from 'socket.io-client';
import { PrismaClient } from '../server/node_modules/@prisma/client/default.js';
import bcrypt from '../server/node_modules/bcryptjs/index.js';
import { ROUTE_PERMISSIONS } from '../server/src/lib/route-permissions.ts';
import { hasPermission } from '../server/src/lib/permissions.ts';

assert.match(process.env.ORDER_TEST_DATABASE ?? '', /^tayta_orders_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL.includes(';database=' + process.env.ORDER_TEST_DATABASE));
const prisma = new PrismaClient();
const base = process.env.BROWSER_TEST_URL;
const profile = await mkdtemp(path.join(tmpdir(), 'tayta-roles-'));
let context; const sockets = [];
const accounts = [
  { role: 'Administrador', pin: '993301', companyId: null },
  { role: 'Jefe de restaurante', pin: '993302', companyId: 'el-tayta' },
  { role: 'Cajero', pin: '993303', companyId: 'el-tayta' },
  { role: 'Mesero', pin: '993304', companyId: 'el-tayta' },
];
async function call(token, method, route, data) {
  const response = await fetch(base + '/api' + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  return { status: response.status, body: await response.json() };
}
async function login(pin, suffix) {
  const result = await call(null, 'POST', '/auth/login', { pin, deviceCode: 'STEP3-' + suffix, terminalName: 'Roles test' });
  assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body;
}
try {
  await prisma.user.update({ where: { id: 'test-user' }, data: { pinHash: bcrypt.hashSync('993300', 4) } });
  const root = await login('993300', 'root');
  for (const account of accounts) {
    const created = await call(root.token, 'POST', '/users', { name: 'Roles ' + account.role, role: account.role, companyId: account.companyId, isActive: true, pin: account.pin });
    assert.equal(created.status, 201, JSON.stringify(created.body)); account.user = created.body;
    account.session = await login(account.pin, account.role.replaceAll(' ', '').slice(0, 10));
    assert.ok(!('pinHash' in created.body));
  }
  const admin = accounts[0], manager = accounts[1], cashier = accounts[2], waiter = accounts[3];
  let denials = 0;
  for (const account of accounts) {
    for (const route of ROUTE_PERMISSIONS.filter(route => !hasPermission(account.role, route.permission))) {
      const endpoint = (route.group === 'reports' ? '' : '/' + route.group) + route.path.replace(/:[A-Za-z]+/g, randomUUID());
      const result = await call(account.session.token, route.method, endpoint, route.method === 'GET' || route.method === 'DELETE' ? undefined : {});
      assert.equal(result.status, 403, account.role + ' ' + endpoint + ': ' + JSON.stringify(result.body)); denials++;
    }
    for (const [route, permission] of [['/catalogs/tables','tables.read'], ['/catalogs/products','products.sale_read'], ['/catalogs/insumos','inventory.read'], ['/catalogs/recipes','recipes.manage'], ['/catalogs/bank-accounts','banks.manage'], ['/catalogs/payment-methods','payments.read'], ['/operations/transactions','cash.read']]) {
      const result = await call(account.session.token, 'GET', route);
      assert.equal(result.status, hasPermission(account.role, permission) ? 200 : 403, account.role + route);
    }
    if (account.companyId) {
      const result = await call(account.session.token, 'GET', '/catalogs/tables?companyId=otra-empresa'); assert.equal(result.status, 403);
      const me = await call(account.session.token, 'GET', '/auth/me'); assert.deepEqual(me.body.companies.map(company => company.id), ['el-tayta']);
      if (account.role === 'Mesero') assert.equal(me.body.companyShifts.length, 0);
    }
  }
  const physical = await call(manager.session.token, 'POST', '/catalogs/tables/physical', { zone: 'Primer Piso', capacity: 4 }); assert.equal(physical.status, 201, JSON.stringify(physical.body));
  const historic = await prisma.order.findFirstOrThrow({ where: { companyId: 'el-tayta', status: 'cobrado' } });
  const historicRead = await call(waiter.session.token, 'GET', '/operations/orders/' + historic.id); assert.equal(historicRead.status, 200);
  assert.ok(!('amountReceived' in historicRead.body) && !('change' in historicRead.body) && !('paymentMethod' in historicRead.body));
  console.log(`PASS: ${denials} denied route/profile combinations and authorized reads/company boundaries over HTTP.`);

  // Jornada completa con sesiones limitadas reales en ambas empresas.
  for (const [companyIndex, company] of (await prisma.company.findMany()).entries()) {
    const operators = {};
    for (const [roleIndex, role] of ['Mesero','Cajero','Jefe de restaurante'].entries()) {
      const pin = String(880000 + companyIndex * 10 + roleIndex);
      const created = await call(root.token,'POST','/users',{name:'Jornada ' + role,role,companyId:company.id,isActive:true,pin});
      assert.equal(created.status,201,JSON.stringify(created.body));
      operators[role] = { user:created.body, ...(await login(pin,'journey-' + companyIndex + '-' + roleIndex)) };
    }
    const cash = await prisma.customPaymentMethod.create({data:{id:randomUUID(),companyId:company.id,name:'Efectivo jornada',category:'Efectivo',icon:'payments'}});
    const dish = await prisma.product.create({data:{id:randomUUID(),companyId:company.id,name:'Plato jornada',description:'',image:'',category:'platos',price:10,available:true}});
    await prisma.table.create({data:{id:randomUUID(),companyId:company.id,number:'QR-' + randomUUID().slice(0,8),capacity:1,zone:'Barra',status:'libre'}});
    const quick = await call(operators.Cajero.token,'POST','/operations/orders/quick-bar',{companyId:company.id,zone:'Barra',clientOpId:randomUUID()});
    assert.equal(quick.status,201,JSON.stringify(quick.body));
    const quickAdded = await call(operators.Cajero.token,'POST',`/operations/orders/${quick.body.id}/items`,{productId:dish.id,quantity:1});
    assert.equal(quickAdded.status,201,JSON.stringify(quickAdded.body));
    assert.equal((await call(operators.Cajero.token,'DELETE',`/operations/orders/${quick.body.id}/items/${quickAdded.body.items[0].id}?clientOpId=${randomUUID()}`)).status,200);
    for (const split of [false,true]) {
      const table = await prisma.table.create({data:{id:randomUUID(),companyId:company.id,number:'JORNADA-' + split,capacity:4,zone:'Primer Piso'}});
      const mozo = operators.Mesero, cajera = operators.Cajero;
      const opened = await call((split ? mozo : cajera).token,'POST','/operations/orders/open',{tableId:table.id,clientOpId:randomUUID()});
      assert.equal(opened.status,201,JSON.stringify(opened.body));
      const orderId = opened.body.id;
      const added = await call(cajera.token,'POST',`/operations/orders/${orderId}/items`,{productId:dish.id,quantity:2});
      assert.equal(added.status,201,JSON.stringify(added.body));
      const lineId = added.body.items[0].id;
      assert.equal((await call(cajera.token,'PATCH',`/operations/orders/${orderId}/items/${lineId}/notes`,{notes:'Sin sal'})).status,200);
      assert.equal((await call(cajera.token,'PATCH',`/operations/orders/${orderId}/items/${lineId}/quantity`,{delta:1,clientOpId:randomUUID()})).status,200);
      assert.equal((await call(cajera.token,'PATCH',`/operations/orders/${orderId}/items/${lineId}/quantity`,{delta:-1,clientOpId:randomUUID()})).status,200);
      assert.equal((await call(cajera.token,'POST',`/operations/orders/${orderId}/send-to-kitchen`,{clientOpId:randomUUID()})).status,200);
      assert.equal((await call(cajera.token,'POST',`/operations/tables/${table.id}/por-cobrar`,{})).status,200);
      if (split) {
        const item = await prisma.orderItem.findFirstOrThrow({where:{orderId}});
        const divided = await call(cajera.token,'POST',`/operations/orders/${orderId}/bills`,{clientOpId:randomUUID(),bills:[1,2].map(i=>({id:randomUUID(),label:'Persona '+i,documentType:'ticket',recipientName:'Receptor '+i,items:[{orderItemId:item.id,quantity:1}]}))});
        assert.equal(divided.status,201,JSON.stringify(divided.body));
        assert.equal(new Set(divided.body.map(b=>b.ticketNumber)).size,2);
        for (const bill of divided.body) {
          const payload={amount:10,amountReceived:20,customPaymentMethodId:cash.id,clientOpId:randomUUID()};
          const paid=await call(cajera.token,'POST',`/operations/bills/${bill.id}/pay`,payload);
          assert.equal(paid.status,200,JSON.stringify(paid.body));
          assert.equal((await call(cajera.token,'POST',`/operations/bills/${bill.id}/pay`,payload)).body.transaction.id,paid.body.transaction.id);
        }
      } else {
        const payload={paymentMethod:cash.name,customPaymentMethodId:cash.id,amountReceived:30,clientOpId:randomUUID()};
        assert.equal((await call(cajera.token,'POST',`/operations/tables/${table.id}/pay`,payload)).status,200);
        assert.equal((await call(cajera.token,'POST',`/operations/tables/${table.id}/pay`,payload)).status,200);
      }
      assert.equal((await prisma.table.findUniqueOrThrow({where:{id:table.id}})).status,'libre');
      const txs=await prisma.transaction.findMany({where:{orderId}});
      assert.equal(txs.reduce((sum,t)=>sum+Number(t.amount),0),20);
      for (const tx of txs) assert.ok(await prisma.operationAudit.findFirst({where:{entityId:tx.id,actorUserId:cajera.user.id,companyId:company.id}}));
    }
    const purchase = await call(operators['Jefe de restaurante'].token,'POST','/operations/purchases',{companyId:company.id,category:'gastos_operativos',documentStatus:'provisional',invoiceNumber:'JORNADA',supplierName:'Proveedor prueba',supplierRuc:'20999999999',total:1,items:[],clientOpId:randomUUID()});
    assert.equal(purchase.status,201,JSON.stringify(purchase.body));
    const shiftPayload={companyId:company.id,targetShift:'Noche',reportedCash:40,initialCashForNext:0,clientOpId:randomUUID()};
    const close = await call(operators.Cajero.token,'POST','/operations/shifts/switch',shiftPayload);
    assert.equal(close.status,200,JSON.stringify(close.body));
    assert.equal((await call(operators.Cajero.token,'POST','/operations/shifts/switch',shiftPayload)).status,200);
  }
  console.log('PASS: ambas empresas con mozo -> cocina -> por cobrar -> cajera, cobro directo/dividido, reintentos sin duplicar, auditoría SQL, mesa libre, compra por jefe y cierre por cajera.');

  const duplicate = await call(root.token, 'POST', '/users', { name: 'duplicate', role: 'Mesero', companyId: 'el-tayta', isActive: true, pin: waiter.pin }); assert.equal(duplicate.status, 409);
  const unsafePin = await call(waiter.session.token, 'PATCH', '/auth/pin', { currentPin: waiter.pin, newPin: '999887' }); assert.equal(unsafePin.status, 403);
  const events = new Map();
  for (const account of accounts) {
    const socket = io(base, { auth: { token: account.session.token }, transports: ['websocket'] }); sockets.push(socket);
    const received = []; events.set(account.role, received);
    socket.onAny((event, payload) => received.push({ event, payload }));
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    socket.emit('join-company', { companyId: 'el-tayta' });
  }
  await new Promise(resolve => setTimeout(resolve, 150));
  const tableId = randomUUID();
  await prisma.table.create({ data: { id: tableId, companyId: 'el-tayta', number: 'ROL-3', capacity: 4, zone: 'Primer Piso' } });
  const product = await prisma.product.create({ data: { id: randomUUID(), companyId: 'el-tayta', name: 'Plato Roles', description: '', image: '', category: 'platos', price: 10, available: true } });
  const opened = await call(waiter.session.token, 'POST', '/operations/orders/open', { tableId, clientOpId: randomUUID(), waiter: 'false identity' }); assert.equal(opened.status, 201);
  const orderId = opened.body.id;
  assert.equal(opened.body.waiter, waiter.user.name);
  assert.equal((await call(waiter.session.token, 'POST', `/operations/orders/${orderId}/items`, { productId: product.id, quantity: 1 })).status, 201);
  assert.equal((await call(manager.session.token, 'POST', `/operations/orders/${orderId}/send-to-kitchen`, { clientOpId: randomUUID() })).status, 200);
  const consultTable = randomUUID();
  await prisma.table.create({ data: { id: consultTable, companyId: 'el-tayta', number: 'ROL-CONSULTA', capacity: 4, zone: 'Primer Piso' } });
  const consultOrder = await call(manager.session.token, 'POST', '/operations/orders/open', { tableId: consultTable, clientOpId: randomUUID() });
  await call(manager.session.token, 'POST', `/operations/orders/${consultOrder.body.id}/items`, { productId: product.id, quantity: 1 });
  await call(manager.session.token, 'POST', `/operations/orders/${consultOrder.body.id}/send-to-kitchen`, { clientOpId: randomUUID() });
  const visualTable = randomUUID();
  await prisma.table.create({data:{id:visualTable,companyId:'el-tayta',number:'ROL-VISUAL',capacity:4,zone:'Primer Piso'}});
  const visualOpen = await call(waiter.session.token,'POST','/operations/orders/open',{tableId:visualTable,clientOpId:randomUUID()});
  assert.equal(visualOpen.status,201);
  assert.equal((await call(waiter.session.token,'POST',`/operations/orders/${visualOpen.body.id}/items`,{productId:product.id,quantity:2})).status,201);
  assert.equal((await call(waiter.session.token,'POST',`/operations/orders/${visualOpen.body.id}/send-to-kitchen`,{clientOpId:randomUUID()})).status,200);
  const movement = await call(cashier.session.token, 'POST', '/operations/transactions', { companyId: 'el-tayta', type: 'INGRESO', description: 'Roles test cash', amount: 1, isIncome: true, clientOpId: randomUUID() }); assert.equal(movement.status, 201, JSON.stringify(movement.body));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.ok(events.get('Cajero').some(e => e.event === 'transaction:changed'));
  assert.ok(!events.get('Mesero').some(e => ['transaction:changed', 'shift:changed', 'kardex:changed'].includes(e.event)));
  assert.ok(events.get('Mesero').some(e => e.event === 'order:changed'));
  const revision = await call(root.token, 'PATCH', '/users/' + waiter.user.id, { name: waiter.user.name, role: waiter.role, companyId: 'el-tayta', isActive: false, expectedVersion: waiter.user.version }); assert.equal(revision.status, 200);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(sockets[3].connected, false);
  assert.equal((await call(waiter.session.token, 'GET', '/catalogs/tables')).status, 401);
  const restored = await call(root.token, 'PATCH', '/users/' + waiter.user.id, { name: waiter.user.name, role: waiter.role, companyId: 'el-tayta', isActive: true, expectedVersion: revision.body.version }); assert.equal(restored.status, 200);
  const stale = await call(root.token, 'PATCH', '/users/' + waiter.user.id, { name: waiter.user.name, role: waiter.role, companyId: 'el-tayta', isActive: true, expectedVersion: waiter.user.version }); assert.equal(stale.status, 409);
  console.log('PASS: user HTTP validation, audit, version conflict, revoked HTTP session and live socket; waiter does not receive cash events.');

  const visualBank = await prisma.bankAccount.create({data:{id:randomUUID(),companyId:'el-tayta',bankName:'BBVA',accountNumber:'PRUEBA',accountType:'Ahorros',currency:'PEN',holderName:'Prueba',alias:'Banco prueba visual',currentBalance:0}});
  for (const [name,category] of [['Plin BBVA','Billetera Digital'],['POS Niubiz','Tarjeta'],['Transferencia BCP','Transferencia Bancaria'],['Yape BCP','Billetera Digital']]) {
    await prisma.customPaymentMethod.create({data:{id:randomUUID(),companyId:'el-tayta',name,category,icon:'payments',bankAccountId:name === 'Plin BBVA' ? visualBank.id : null,requiresReferenceNumber:name === 'Plin BBVA'}});
  }
  // Persistent Chrome profiles: pending close survives a complete browser restart.
  const opts = { executablePath: process.env.CHROME_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, viewport: { width: 1440, height: 1000 } };
  async function captureCashRoles(stage) {
    for (const account of [admin, manager, cashier]) {
      const dir=await mkdtemp(path.join(tmpdir(),'tayta-cash-view-'));
      const browser=await chromium.launchPersistentContext(dir,opts);
      try {
        const tab=browser.pages()[0]; await tab.goto(base);
        await tab.getByPlaceholder('Ingresa tu PIN').fill(account.pin); await tab.locator('#btn-login-submit').click();
        await tab.locator('#btn-logout').waitFor();
        if(account === admin) await tab.locator('#btn-switch-tayta').click();
        await tab.getByRole('button',{name:/Libro de Caja/}).click();
        await tab.getByText(account === admin ? 'Ingresos acumulados' : 'Ingresos del turno',{exact:true}).waitFor();
        await tab.getByRole('heading',{name:'Cobros por medio de pago',exact:true}).waitFor();
        await tab.getByRole('heading',{name:'Plin BBVA',exact:true}).waitFor();
        await tab.waitForTimeout(800);
        await tab.screenshot({path:'/tmp/tayta-caja-'+account.role.replaceAll(' ','-')+'-'+stage+'.png'});
        if(stage==='despues') {
          const panel=tab.getByRole('region',{name:'Cobros por medio de pago'});
          const search=tab.getByPlaceholder('Buscar (banco, ref, detalle)...');
          await search.fill('yape');
          await tab.getByRole('button',{name:'Ingresos',exact:true}).click();
          await search.focus();
          let release; let started; let finished;
          const requestFinished=new Promise(resolve=>{finished=resolve});
          const gate=new Promise(resolve=>{release=resolve});
          const requestStarted=new Promise(resolve=>{started=resolve});
          await tab.route('**/api/operations/payment-summary*',async route=>{started();await gate;await route.continue();finished();});
          const positions=async()=>({cards:await panel.locator('article').first().boundingBox(),table:await tab.getByText('Movimientos Registrados',{exact:true}).boundingBox()});
          const before=await positions();
          await Promise.race([requestStarted,new Promise((_,reject)=>setTimeout(()=>reject(new Error('No llegó refresco automático')),22000))]);
          try {
            await tab.waitForTimeout(350);
            assert.deepEqual(await positions(),before,'El refresco no desplaza tarjetas ni tabla');
            assert.equal(await search.inputValue(),'yape');
            assert.equal(await search.evaluate(el=>el===document.activeElement),true);
            assert.equal(await panel.getByText('Actualizando resumen…',{exact:true}).count(),0);
          } finally {release();await requestFinished;}
          await tab.unroute('**/api/operations/payment-summary*');
          await search.fill('');
          await tab.getByRole('button',{name:'Todos',exact:true}).click();
          console.log('PASS: refresco demorado sin salto ni pérdida de foco/filtro para '+account.role);
        }
        if(stage==='despues' && account===admin) {
          await tab.evaluate(() => document.documentElement.setAttribute('data-theme','light'));
          await tab.screenshot({path:'/tmp/tayta-payment-summary-light.png'});
          const summaryPanel=tab.getByRole('region',{name:'Cobros por medio de pago'});
          const priorAmounts=await summaryPanel.locator('article').allTextContents();
          await tab.route('**/api/operations/payment-summary*',route=>route.abort());
          await summaryPanel.getByText('No se pudo actualizar el resumen.',{exact:false}).waitFor({timeout:25000});
          assert.deepEqual(await summaryPanel.locator('article').allTextContents(),priorAmounts);
          await tab.unroute('**/api/operations/payment-summary*');
          await summaryPanel.getByRole('button',{name:'Reintentar'}).click();
          await summaryPanel.getByRole('button',{name:'Reintentar'}).waitFor({state:'hidden'});
          await tab.setViewportSize({width:390,height:844});
          await tab.waitForTimeout(700);
          await summaryPanel.scrollIntoViewIfNeeded();
          const bounds=await summaryPanel.boundingBox();
          assert.ok(bounds && bounds.x>=0 && bounds.x+bounds.width<=391);
          await summaryPanel.screenshot({path:'/tmp/tayta-payment-summary-mobile-panel.png'});
          await tab.screenshot({path:'/tmp/tayta-payment-summary-mobile.png',fullPage:true});
        }
        if(stage==='despues' && account!==admin) {
          const metric=tab.locator('div').filter({has:tab.getByText('Ingresos del turno',{exact:true})});
          assert.ok((await tab.locator('body').innerText()).includes('S/ 0.00'));
        }
      } finally {await browser.close();}
    }
  }
  await captureCashRoles('antes');
  const closeProfile = await mkdtemp(path.join(tmpdir(), 'tayta-close-'));
  let pendingBrowser = await chromium.launchPersistentContext(closeProfile, opts);
  let pendingPage = pendingBrowser.pages()[0];
  await pendingPage.goto(base);
  await pendingPage.getByPlaceholder('Ingresa tu PIN').fill(cashier.pin);
  await pendingPage.locator('#btn-login-submit').click();
  await pendingPage.locator('#btn-logout').waitFor();
  await pendingPage.getByRole('button', {name:/Libro de Caja/}).click();
  const beforeState = await prisma.companyShift.findUniqueOrThrow({where:{companyId:'el-tayta'}});
  const beforeCount = await prisma.shiftRecord.count({where:{companyId:'el-tayta'}});
  await pendingPage.route('**/api/operations/shifts/switch', route => route.abort());
  await pendingPage.getByRole('button',{name:/Cerrar \/ Cambiar Turno/}).click();
  await pendingPage.getByRole('button',{name:/Confirmar Cierre/}).click();
  await pendingPage.waitForFunction(() => JSON.parse(localStorage.getItem('ts_pending_queue_v2') || '[]').some(op => op.op === 'switchShift'));
  assert.equal((await prisma.companyShift.findUniqueOrThrow({where:{companyId:'el-tayta'}})).currentShift,beforeState.currentShift);
  await pendingPage.screenshot({path:'/tmp/tayta-cierre-pendiente.png'});
  await pendingBrowser.close();
  pendingBrowser = await chromium.launchPersistentContext(closeProfile, opts);
  pendingPage = pendingBrowser.pages()[0];
  await pendingPage.goto(base);
  await pendingPage.waitForFunction(() => !JSON.parse(localStorage.getItem('ts_pending_queue_v2') || '[]').some(op => op.op === 'switchShift'),null,{timeout:30000});
  await pendingPage.getByRole('button',{name:/Libro de Caja/}).click();
  assert.equal(await prisma.shiftRecord.count({where:{companyId:'el-tayta'}}),beforeCount+1);
  assert.notEqual((await prisma.companyShift.findUniqueOrThrow({where:{companyId:'el-tayta'}})).currentShift,beforeState.currentShift);
  await pendingPage.screenshot({path:'/tmp/tayta-cierre-recuperado.png'});
  await pendingBrowser.close();
  await captureCashRoles('despues');
  console.log('PASS: cierre pendiente conserva turno; reinicio completo de Chrome recupera y confirma una sola vez.');
  context = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROME_EXECUTABLE || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, viewport: { width: 1440, height: 1000 } });
  const page = context.pages()[0]; const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(base);
  for (const account of [waiter, cashier, manager, admin]) {
    const forbiddenFetches = [];
    const listener = response => { if (response.url().includes('/api/') && response.status() === 403) forbiddenFetches.push(response.url()); };
    page.on('response', listener);
    await page.getByPlaceholder('Ingresa tu PIN').fill(account.pin); await page.locator('#btn-login-submit').click();
    await page.locator('#btn-logout').waitFor();
    if (account === admin) await page.locator('#btn-switch-tayta').click();
    await page.getByText('ROL-3', { exact: true }).waitFor();
    if (account === admin) {
      await page.getByRole('button',{name:/Sobres de ahorro/}).click();
      await page.getByRole('button',{name:'Crear sobre'}).click();
      await page.getByLabel('Nombre del sobre').fill('Reserva de prueba');
      await page.getByLabel('Saldo inicial').fill('1.25');
      await page.getByLabel('Motivo').fill('Conteo inicial');
      await page.getByRole('button',{name:'Guardar apertura'}).click();
      await page.getByText('Movimiento registrado.').waitFor();
      await page.getByRole('button',{name:'Transferencia interna'}).click();
      await page.getByLabel('Origen',{exact:true}).selectOption({label:'Reserva de prueba'});
      await page.getByLabel('Importe').fill('0.25');
      await page.getByLabel('Motivo').fill('Retorno a caja');
      await page.route('**/api/envelopes/transfer?*', async route => {
        const receipt = await route.fetch();
        assert.equal(receipt.status(), 200);
        await route.abort('failed');
      }, {times:1});
      await page.getByText('Después de la transferencia').waitFor();
      await page.screenshot({path:'/tmp/tayta-sobres-transferencia.png'});
      await page.getByRole('button',{name:'Registrar transferencia'}).click();
      const verify = page.getByRole('button',{name:'Verificar movimiento'});
      await verify.waitFor();
      await context.setOffline(true);
      await page.getByText(/Sin conexión\./).last().waitFor();
      assert.ok(await verify.isDisabled());
      await context.setOffline(false);
      await verify.click();
      await page.getByText(/Reserva de prueba → Caja general/).waitFor();
      const longName = 'Reserva para servicios del restaurante '.repeat(2).trim();
      await page.getByRole('button',{name:'Renombrar'}).first().click();
      const rename = page.getByLabel('Nombre',{exact:true});
      await rename.fill(longName);
      await rename.press('Tab');
      await page.keyboard.press('Enter');
      await page.getByText(longName,{exact:true}).first().waitFor();
      const envelopes = page.locator('section').filter({has:page.getByRole('heading',{name:'Mis sobres'})});
      await envelopes.getByText('S/ 1.00',{exact:true}).waitFor();
      for (const [name,amount] of [['Sobre vacío','0'],['Reserva acumulada','12345678.90']]) {
        await page.getByRole('button',{name:'Crear sobre'}).click();
        await page.getByLabel('Nombre del sobre').fill(name);
        await page.getByLabel('Saldo inicial').fill(amount);
        await page.getByLabel('Motivo').fill('Prueba de presentación');
        await page.getByRole('button',{name:'Guardar apertura'}).click();
        await envelopes.getByText(name,{exact:true}).waitFor();
      }
      await envelopes.getByText('Sobre vacío',{exact:true}).locator('xpath=../../..').getByRole('button',{name:'Desactivar'}).click();
      await envelopes.getByText('Sobre vacío · Inactivo',{exact:true}).waitFor();
      await envelopes.getByText('Sobre vacío · Inactivo',{exact:true}).locator('xpath=../../..').getByRole('button',{name:'Eliminar'}).click();
      const deleteDialog=page.getByRole('alertdialog',{name:'Eliminar sobre'});
      await deleteDialog.getByText(/historial se conserva/).waitFor();
      await page.keyboard.press('Escape');
      await deleteDialog.waitFor({state:'detached'});
      await envelopes.getByText('Sobre vacío · Inactivo',{exact:true}).waitFor();
      for (const theme of ['light','dark']) {
        for (const [width,height,zoom] of [[1366,768,1],[1920,1080,1],[390,844,1],[1366,768,2]]) {
          await page.setViewportSize({width,height});
          await page.evaluate(({theme,zoom})=>{
            document.documentElement.setAttribute('data-theme',theme);
            document.documentElement.style.zoom=String(zoom);
          },{theme,zoom});
          await page.getByRole('button',{name:'Crear sobre'}).focus();
          await page.keyboard.press('Enter');
          const balances = await envelopes.locator('dl').evaluateAll(list => list.map(dl => {
            const box = dl.parentElement.getBoundingClientRect();
            const amount = dl.querySelector('dd').getBoundingClientRect();
            const name = dl.previousElementSibling.getBoundingClientRect();
            return {text:dl.querySelector('dd').textContent, fits:amount.left >= box.left-1 && amount.right <= box.right+1,
              aligned:amount.left >= name.right-1 || (dl.getBoundingClientRect().top >= name.bottom-1 && Math.abs(amount.left-name.left)<1)};
          }));
          assert.deepEqual(balances.map(b=>b.text).sort(),['S/ 0.00','S/ 1.00','S/ 12345678.90']);
          assert.ok(balances.every(b=>b.fits && b.aligned),JSON.stringify(balances));
          const form=page.locator('form').filter({has:page.getByLabel('Nombre del sobre')});
          const layout=await form.evaluate(el=>{
            const main=el.closest('main');
            const field=el.querySelector('[name=reason]').getBoundingClientRect();
            const button=el.querySelector('button').getBoundingClientRect();
            return {gap:button.top-field.bottom,height:button.height,overflow:main.scrollWidth-main.clientWidth};
          });
          assert.ok(layout.gap>=16*zoom-1 && layout.height>=40*zoom-1 && layout.overflow<=1,JSON.stringify(layout));
          await page.waitForTimeout(400); await page.screenshot({path:`/tmp/tayta-sobres-${theme}-${width}${zoom>1?'-zoom':''}.png`});
        }
      }
      await page.evaluate(()=>document.documentElement.style.zoom='');
      await page.setViewportSize({width:1440,height:1000});
      await page.getByRole('button',{name:/Mesas & POS/}).click();
    }
    const content = await page.locator('body').innerText();
    if (account !== admin) {
      assert.ok(!content.includes('Food Cost')); assert.ok(!content.includes('Cuentas & Bancos')); assert.ok(!content.includes('Reportes & Métricas'));
      assert.equal(await page.locator('#btn-switch-sabroso').count(), 0);
    }
    assert.equal(await page.getByRole('button', { name: /Nueva Mesa/ }).count(), account === manager || account === admin ? 1 : 0);
    assert.equal(await page.locator('#btn-sidebar-shift').count(), account === waiter ? 0 : 1);
    await page.getByText('ROL-3', { exact: true }).click();
    if (account === waiter) {
      assert.equal(await page.getByRole('button', { name: 'Cobrar Mesa' }).count(), 0);
      await page.getByRole('button', { name: 'Marcar por cobrar' }).click();
      await page.getByText('ROL-3', { exact: true }).waitFor();
      await page.getByText('ROL-3', { exact: true }).click();
      await page.getByRole('button', { name: 'Marcar por cobrar' }).waitFor();
    } else if (account === cashier) {
      // A por-cobrar table opens payment directly. Inspect another active order.
      await page.getByRole('button', { name: /Mesas & POS/ }).click();
      await page.getByText('ROL-CONSULTA', { exact: true }).click();
      await page.getByText('Comanda Actual', { exact: true }).waitFor();
      assert.equal(await page.getByTitle('Aumentar', { exact: true }).count(), 1);
      assert.equal(await page.getByTitle('Disminuir', { exact: true }).count(), 1);
      assert.equal(await page.locator('#btn-send-to-kitchen').count(), 1);
      assert.equal(await page.getByRole('button', {name:'Agregar Plato Roles'}).isEnabled(), true);
      assert.ok((await page.locator('#order-taking-screen header').innerText()).includes('Atendido por:'));
      await page.locator('#btn-proceed-to-payment').click();
      const pendingId = randomUUID();
      await page.evaluate(({ orderId, pendingId }) => {
        localStorage.setItem('ts_diner_bills_' + orderId, JSON.stringify([{ recipientName: 'LEGACY-PRIVATE-RECIPIENT' }]));
        localStorage.setItem('ts_pending_queue_v2', JSON.stringify([{ clientOpId: pendingId, entity: 'order', op: 'createDinerBills', payload: { orderId, bills: [] }, authorId: 'another-user', deviceId: 'another-device', companyId: 'el-tayta', createdAt: new Date().toISOString() }]));
      }, { orderId: consultOrder.body.id, pendingId });
      await page.reload();
      await page.getByText('ROL-CONSULTA', { exact: true }).click();
      await page.getByRole('button', { name: 'Confirmar reparto', exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Confirmar reparto', exact: true }).isDisabled(), true);
      assert.ok(!(await page.locator('body').innerText()).includes('LEGACY-PRIVATE-RECIPIENT'));
      const retained = await page.evaluate(() => JSON.parse(localStorage.getItem('ts_pending_queue_v2')));
      assert.equal(retained[0].authorId, 'another-user'); assert.equal(retained[0].deviceId, 'another-device');
      await page.evaluate(() => localStorage.removeItem('ts_pending_queue_v2'));
      console.log('PASS: foreign pending diner account blocks collection; legacy recipient cache is not displayed and original authorship is retained.');
      await page.reload();
      await page.getByText('ROL-VISUAL', {exact:true}).click();
      await page.locator('#btn-proceed-to-payment').click();
      await page.locator('div.fixed').filter({has:page.locator('#receipt-paper')}).locator('button').first().click();
      await page.getByRole('switch').click();
      const first = page.getByRole('button', {name:/Comensal 1.*Seleccionado/});
      await first.waitFor();
      assert.equal(await first.getAttribute('aria-pressed'),'true');
      await page.getByRole('button',{name:'Quitar una unidad de Plato Roles'}).click();
      await page.getByRole('button',{name:/Comensal 2/}).click();
      await page.getByText('1 disponible', {exact:true}).waitFor();
      for (const theme of ['light','dark']) {
        await page.evaluate(theme => document.documentElement.setAttribute('data-theme',theme),theme);
        await page.screenshot({path:`/tmp/cuentas-reparto-${theme}.png`});
      }
      await page.getByRole('button',{name:'Añadir una unidad de Plato Roles'}).click();
      await page.getByText('Sin unidades disponibles', {exact:false}).waitFor();
      await page.getByRole('button',{name:'Confirmar reparto'}).click();
      await page.getByRole('heading',{name:/Cuentas de la mesa/}).waitFor();
      assert.equal(await page.getByRole('button',{name:/Seleccionado/}).first().getAttribute('aria-pressed'),'true');
      for (const theme of ['light','dark']) {
        await page.evaluate(theme => document.documentElement.setAttribute('data-theme',theme),theme);
        await page.screenshot({path:`/tmp/cuentas-cobro-${theme}.png`});
      }
      await page.getByRole('button',{name:/Plin BBVA/}).click();
      await page.getByPlaceholder('Ej. OP-948102 o 6 dígitos de Yape/Plin').fill('OP-948102');
      await page.getByRole('button',{name:/Registrar abono/}).click();
      const receiptDialog = page.getByRole('dialog',{name:'Ticket interno'});
      await receiptDialog.getByText('Ref. OP-948102').waitFor();
      await receiptDialog.getByRole('button',{name:'Cerrar ticket'}).click();
      console.log('PASS: reparto visual claro/oscuro, selección, disponibilidad y abono con referencia.');
      await page.getByRole('button', { name: /Mesas & POS/ }).click();
      await page.getByRole('button', { name: /Libro de Caja/ }).click();
      assert.equal(await page.getByText('Saldo en Bancos', { exact: true }).count(), 0);
    }
    assert.deepEqual(forbiddenFetches, [], account.role + ' must not fetch forbidden sources');
    page.off('response', listener);
    await page.screenshot({ path: '/tmp/tayta-role-' + account.role.replaceAll(' ', '-') + '.png' });
    await page.locator('#btn-logout').click();
  }
  await page.getByPlaceholder('Ingresa tu PIN').fill(admin.pin); await page.locator('#btn-login-submit').click();
  await page.getByRole('button', { name: /Configuración/ }).click();
  await page.getByRole('button', { name: 'Usuarios', exact: true }).click();
  await page.screenshot({ path: '/tmp/tayta-usuarios-oscuro.png', fullPage: true });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: '/tmp/tayta-usuarios-claro-movil.png', fullPage: true });
  assert.ok(await page.getByRole('heading', { name: 'Usuarios y perfiles' }).isVisible());
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.getByLabel('Nombre', { exact: true }).fill('Usuario visual paso 3');
  await page.getByLabel('PIN', { exact: true }).fill(waiter.pin);
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByLabel('Nombre', { exact: true }).inputValue(), 'Usuario visual paso 3');
  assert.equal(await page.getByLabel('PIN', { exact: true }).inputValue(), waiter.pin);

  await page.getByLabel('Perfil', { exact: true }).selectOption('Mesero');
  await page.getByLabel('Empresa', { exact: true }).selectOption('el-tayta');
  await page.getByLabel('PIN', { exact: true }).fill('993305');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.getByRole('button', { name: /Usuario visual paso 3/ }).click();
  await page.getByLabel('Perfil', { exact: true }).selectOption('Cajero');
  await page.getByLabel('Nuevo PIN (dejar vacío para conservar)', { exact: true }).fill('993306');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.getByRole('button', { name: /Usuario visual paso 3.*Cajero/ }).waitFor();
  assert.equal((await login('993306', 'visual')).user.role, 'Cajero');
  const wrongPin = await call(null, 'POST', '/auth/login', { pin: '993305', deviceCode: 'STEP3-old-pin' }); assert.equal(wrongPin.status, 401);
  await page.getByRole('button', { name: /Usuario visual paso 3.*Cajero/ }).click();
  await page.getByLabel('Usuario activo', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.getByRole('button', { name: /Usuario visual paso 3.*Inactivo/ }).waitFor();
  const disabled = await call(null, 'POST', '/auth/login', { pin: '993306', deviceCode: 'STEP3-disabled' }); assert.equal(disabled.status, 401);
  const managed = await prisma.user.findFirstOrThrow({ where: { name: 'Usuario visual paso 3' } });
  assert.equal(await prisma.userAccessAudit.count({ where: { subjectUserId: managed.id } }), 3);
  console.log('PASS: administrator UI creates, edits role, resets PIN and disables user; SQL audit and login reflect every change.');
  await page.getByRole('button', { name: /Usuario visual paso 3.*Inactivo/ }).click();
  await page.getByRole('button', { name: 'Archivar usuario', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar archivo', exact: true }).click();
  await page.getByText('Usuario archivado.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: /Usuario visual paso 3/ }).count(),0);
  await page.getByRole('button', { name: 'Archivados', exact: true }).click();
  await page.getByLabel('Buscar archivados').fill('Usuario visual');
  await page.getByRole('button', { name: /Usuario visual paso 3/ }).click();
  await page.getByLabel('Nuevo PIN para restaurar').fill('993307');
  await page.getByRole('button', { name: 'Restaurar usuario', exact: true }).click();
  await page.getByText('Usuario restaurado como inactivo.', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Equipo actual', exact: true }).click();
  await page.getByRole('button', { name: /Usuario visual paso 3.*Inactivo/ }).waitFor();
  assert.equal((await call(null,'POST','/auth/login',{pin:'993307',deviceCode:'STEP3-restored'})).status,401);
  assert.equal(await prisma.userAccessAudit.count({where:{subjectUserId:managed.id}}),5);
  console.log('PASS: archivo y restauración por interfaz preservan usuario y auditoría; restaurado permanece inactivo.');


  const publicKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ format: 'jwk' });
  const registered = await call(manager.session.token, 'POST', '/sync/signing-keys', { kty: publicKey.kty, crv: publicKey.crv, x: publicKey.x, y: publicKey.y }); assert.equal(registered.status, 201);
  await page.getByRole('button', { name: 'Seguridad', exact: true }).click();
  const row = page.locator('li').filter({ hasText: registered.body.id });
  await row.getByRole('button', { name: 'Revocar clave', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar revocación', exact: true }).click();
  await row.getByText(/Revocada:/).waitFor();
  const revoked = await prisma.offlineSigningKey.findUniqueOrThrow({ where: { id: registered.body.id } });
  assert.equal(revoked.revokedBy, admin.user.id);
  assert.ok(revoked.revokedAt);
  assert.equal(await prisma.userAccessAudit.count({ where: { subjectUserId: manager.user.id, action: 'revocar_clave_offline' } }), 1);
  const listed = await call(admin.session.token, 'GET', '/sync/signing-keys');
  assert.equal(listed.status, 200); assert.ok(listed.body.every(key => !('publicKey' in key) && !('fingerprint' in key)));
  await page.screenshot({ path: '/tmp/tayta-role-security.png' });
  console.log('PASS: key revocation via administrator UI audited in SQL; list excludes key material.');
  // A permission change must clear the live UI, not only reject the next API call.
  let victim = await prisma.user.findUniqueOrThrow({ where: { id: managed.id } });
  const enabled = await call(root.token, 'PATCH', '/users/' + victim.id, { name: victim.name, role: 'Cajero', companyId: 'el-tayta', isActive: true, expectedVersion: victim.version }); assert.equal(enabled.status, 200);
  await page.locator('#btn-logout').click();
  await page.getByPlaceholder('Ingresa tu PIN').fill('993307'); await page.locator('#btn-login-submit').click();
  await page.getByText('ROL-3', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Libro de Caja/ }).click();
  await page.getByText('Movimientos Registrados', { exact: true }).waitFor();
  const narrowed = await call(root.token, 'PATCH', '/users/' + victim.id, { name: victim.name, role: 'Mesero', companyId: 'otra-empresa', isActive: true, expectedVersion: enabled.body.version }); assert.equal(narrowed.status, 200);
  await page.getByPlaceholder('Ingresa tu PIN').waitFor();
  await page.getByPlaceholder('Ingresa tu PIN').fill('993307'); await page.locator('#btn-login-submit').click();
  await page.locator('#btn-logout').waitFor();
  await page.getByText('Salón & Mesas: Otra', { exact: true }).waitFor();
  assert.equal(await page.getByText('ROL-3', { exact: true }).count(), 0);
  assert.equal(await page.getByText('Movimientos Registrados', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /Libro de Caja/ }).count(), 0);
  console.log('PASS: live role/company change closes browser session and prevents financial/table cache reuse on login.');
  assert.deepEqual(pageErrors, []);
  console.log('PASS: all four profiles rendered, company selectors and financial indicators restricted; waiter marks billing without entering payment.');
} finally { for (const socket of sockets) socket.disconnect(); if (context) await context.close(); await prisma.$disconnect(); }
