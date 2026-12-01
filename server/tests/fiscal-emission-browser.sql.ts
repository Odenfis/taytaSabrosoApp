// Interfaz de emisión real con el interruptor del servidor encendido. Base efímera; no contacta a SUNAT.
import assert from 'node:assert/strict';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {prisma} from '../src/lib/prisma.js';
assert.match(process.env.USER_TEST_DATABASE??'',/^tayta_users_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL?.includes(';database='+process.env.USER_TEST_DATABASE));
process.env.FISCAL_PROD_ENABLED='true';
process.env.JWT_SECRET='isolated-fiscal-emission-browser-secret';
const shots=process.env.FISCAL_SCREENSHOT_DIR??'/tmp';
const C='el-tayta';
const {createApp}=await import('../src/app.js');const {createServer}=await import('node:http');
const bcrypt=await import('bcryptjs');
if(!await prisma.company.findUnique({where:{id:C}}))await prisma.company.create({data:{id:C,name:'Tayta',tradeName:'EL TAYTA',ruc:'20000000001',specialty:'',themeColor:'',accentColor:'',badgeText:'',address:'AV. PRUEBA 1'}});
const company=await prisma.company.findUniqueOrThrow({where:{id:C}});
await prisma.user.create({data:{id:'emi-admin',name:'Administrador Emisión',role:'Administrador',companyId:null,assignedCompanyId:null,pinHash:bcrypt.default.hashSync('771122',4),terminal:'Test'}});
await prisma.table.create({data:{id:'emi-ui-table',companyId:C,number:'EMI-UI',capacity:2,zone:'Primer Piso',status:'por_cobrar',currentOrderId:'emi-ui-order'}});
await prisma.order.create({data:{id:'emi-ui-order',tableId:'emi-ui-table',tableNumber:'EMI-UI',companyId:C,ticketNumber:'EMI-UI-1',zone:'Primer Piso',waiter:'Prueba',createdAt:'00:00',subtotal:52.49,igv:5.51,total:58,status:'por_cobrar',clientOpId:randomUUID(),
 items:{create:[{id:randomUUID(),name:'1/2 POLLO - DELIVERY',price:38,quantity:1,status:'servido',addedAt:'00:00'},{id:randomUUID(),name:'ARROZ BLANCO',price:5,quantity:4,status:'servido',addedAt:'00:00'}]}}});
const web=express();web.use(express.static(path.resolve('../dist')));web.use(createApp());
const server=createServer(web);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const {chromium}=await import('playwright');
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const port=(server.address() as {port:number}).port;
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('response',async r=>{if(r.url().includes('/api/fiscal-production')&&r.status()>=400)console.log('FISCAL-PROD HTTP',r.status(),r.url(),await r.text())});
 page.on('dialog',d=>void d.accept());
 await page.goto(`http://127.0.0.1:${port}`);
 await page.getByPlaceholder('Ingresa tu PIN').fill('771122');await page.locator('#btn-login-submit').click();
 await page.locator('#btn-logout').waitFor();

 // Configuración y activación
 await page.getByRole('button',{name:/Configuración/}).click();
 await page.getByRole('button',{name:'Facturación electrónica',exact:true}).click();
 const settings=page.getByRole('region',{name:'Facturación electrónica'});
 await settings.getByLabel('Empresa').selectOption(C);
 assert.equal(await settings.getByLabel('RUC',{exact:true}).inputValue(),company.ruc,'RUC precargado de la empresa');
 await settings.getByLabel('Razón social').fill('EMISOR PRODUCCION PRUEBA SAC');
 await settings.getByLabel('Teléfono').fill('917877253');
 await settings.getByLabel('Dirección fiscal').fill('AV. ALFONSO UGARTE MZA. D LOTE. 6 - PAITA - PIURA');
 await settings.getByRole('button',{name:'Guardar configuración'}).click();
 await settings.getByText(/Configuración guardada/).waitFor();
 await settings.getByRole('button',{name:'Activar emisión'}).click();
 await settings.getByText('Emisión activa',{exact:true}).waitFor();
 await page.screenshot({path:`${shots}/emision-config.png`,fullPage:true});

 // Cobro con factura pedida antes de cobrar
 await page.locator('#btn-switch-tayta').click();
 await page.getByRole('button',{name:/Mesas & POS/}).click();await page.locator('#table-card-emi-ui-table').click();
 const panel=page.getByRole('region',{name:'Comprobante electrónico'});
 await panel.waitFor();
 await panel.getByLabel('Tipo').selectOption('01');
 await panel.getByLabel('RUC',{exact:true}).fill('20000000002');
 await panel.getByLabel('Razón social').fill('CLIENTE DEMO E.I.R.L.');
 await panel.getByLabel('Dirección').fill('PAITA');
 await panel.getByRole('button',{name:'Guardar datos'}).click();
 await panel.getByText('Datos del comprobante guardados.').waitFor();
 await page.screenshot({path:`${shots}/emision-cobro.png`,fullPage:true});
 await page.locator('#btn-confirm-payment').click();await page.getByText('Pago Completado con Éxito').waitFor();
 const receiptPanel=page.getByRole('region',{name:'Comprobante electrónico'});
 await receiptPanel.getByRole('button',{name:'Emitir ahora'}).click();
 await receiptPanel.getByText('Factura FF02-1',{exact:true}).waitFor();
 await receiptPanel.getByText('Preparado: pendiente de firma y envío a SUNAT').waitFor();
 await page.screenshot({path:`${shots}/emision-ticket.png`,fullPage:true});
 const doc=await prisma.fiscalDocument.findFirstOrThrow({where:{orderId:'emi-ui-order'}});
 const snapshot=JSON.parse(doc.snapshot);
 assert.deepEqual([doc.number,doc.documentType,snapshot.recipient.id,snapshot.recipient.address,snapshot.cashier],['FF02-1','01','20000000002','PAITA','Administrador Emisión']);
 assert.equal(await prisma.transaction.count({where:{orderId:'emi-ui-order',isIncome:true}}),1,'un solo cobro');

 // RUC equivocado: nota de crédito y factura nueva desde el ticket.
 await receiptPanel.getByRole('button',{name:'Corregir comprobante'}).click();
 await receiptPanel.getByLabel('RUC',{exact:true}).fill('20000000003');
 await receiptPanel.getByLabel('Razón social').fill('CLIENTE CORRECTO SAC');
 await receiptPanel.getByLabel('Motivo').selectOption('02');
 await receiptPanel.getByLabel('Detalle (opcional)').fill('RUC DIGITADO CON ERROR');
 await page.screenshot({path:`${shots}/emision-corregir.png`,fullPage:true});
 await receiptPanel.getByRole('button',{name:'Anular y emitir nuevo'}).click();
 await receiptPanel.getByText('Se anuló FF02-1 con la nota FC02-1 y se emitió FF02-2.').waitFor();
 await receiptPanel.getByText('Factura FF02-2',{exact:true}).waitFor();
 const nc=await prisma.fiscalDocument.findFirstOrThrow({where:{orderId:'emi-ui-order',documentType:'07'}});
 assert.deepEqual([nc.number,nc.referenceId,JSON.parse(nc.snapshot).reference.reasonCode],['FC02-1',doc.id,'02']);
 assert.equal(JSON.parse((await prisma.fiscalDocument.findFirstOrThrow({where:{number:'FF02-2'}})).snapshot).recipient.id,'20000000003');
 assert.equal(await prisma.transaction.count({where:{orderId:'emi-ui-order',isIncome:true}}),1,'la corrección no toca la caja');

 // Seguimiento en Configuración
 await page.getByRole('button',{name:'Volver a Mesas'}).click();
 await page.getByRole('button',{name:/Configuración/}).click();
 await page.getByRole('button',{name:'Facturación electrónica',exact:true}).click();
 await settings.getByLabel('Empresa').selectOption(C);
 await settings.getByText(/FF02-1/).first().waitFor();
 await settings.getByText('Anulado con FC02-1').waitFor();
 // Anulación sin reemplazo, solo administrador.
 await settings.getByRole('button',{name:'Anular con nota de crédito'}).click();
 await settings.getByLabel('Detalle',{exact:true}).fill('DEVOLUCION TOTAL DEL PEDIDO');
 await settings.getByLabel('Motivo').selectOption('06');
 await settings.getByRole('button',{name:'Emitir nota'}).click();
 await settings.getByText('Nota de crédito FC02-2 preparada para FF02-2.').waitFor();
 await settings.getByText('Anulado con FC02-2').waitFor();
 assert.equal(await settings.getByRole('button',{name:'Anular con nota de crédito'}).count(),0,'no quedan comprobantes vigentes');
 await page.evaluate(()=>document.documentElement.setAttribute('data-theme','dark'));
 await page.screenshot({path:`${shots}/emision-config-dark.png`,fullPage:true});
 await page.setViewportSize({width:390,height:844});
 await page.screenshot({path:`${shots}/emision-config-mobile.png`,fullPage:true});
 assert.deepEqual(errors,[]);
 console.log('PASS fiscal emisión navegador: configuración y activación, factura pedida antes del cobro, cobro único, «Emitir ahora», corrección con nota de crédito, anulación desde Configuración, seguimiento y temas.');
}finally{
 await browser.close();await new Promise<void>(resolve=>server.close(()=>resolve()));
 delete process.env.FISCAL_PROD_ENABLED;
 await prisma.$disconnect();
}
