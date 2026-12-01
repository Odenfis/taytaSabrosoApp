// Emisión automática posterior al cobro. Base efímera; no contacta a SUNAT ni toca servicios de pago.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prisma} from '../src/lib/prisma.js';
import {fiscalProductionProfileSchema,saveFiscalProductionProfile,setFiscalProductionEnabled} from '../src/services/fiscal-production.service.js';
import {pendingProductionSources,prepareProductionDocument,productionSourceStatus,runEmissionSweep,saveProductionIntent,listProductionDocuments} from '../src/services/fiscal-emission.service.js';
import {fiscalUnsignedXml,type FiscalSnapshot} from '../src/lib/fiscal-artifacts.js';
assert.match(process.env.USER_TEST_DATABASE??'',/^tayta_users_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL?.includes(';database='+process.env.USER_TEST_DATABASE));
const actor={userId:'emi-cajero',deviceId:'test-device'};
const C='emi-tayta';
const code=(e:unknown)=>(e as {code?:string}).code;
const rejectsWith=async(p:Promise<unknown>,expected:string)=>{await assert.rejects(p,(e:unknown)=>{assert.equal(code(e),expected);return true;});};
process.env.FISCAL_PROD_ENABLED='true';
process.env.FISCAL_EMISSION_GRACE_SECONDS='180';
const minutes=(m:number)=>new Date(Date.now()+m*60000);
type Item={name:string;price:number;quantity:number};
async function sale(ticket:string,items:Item[],closedUtc:Date|null,payments:[string,number][]=[],status='cobrado'){
 const id=randomUUID(),total=items.reduce((s,i)=>s+i.price*i.quantity,0);
 await prisma.order.create({data:{id,companyId:C,ticketNumber:ticket,zone:'Salón',waiter:'Mozo',createdAt:'12:00',subtotal:0,igv:0,total,status,closedUtc,clientOpId:randomUUID(),
  items:{create:items.map(i=>({id:randomUUID(),name:i.name,price:i.price,quantity:i.quantity,status:'servido',addedAt:'12:00'}))}}});
 for(const [method,amount] of payments){const tx=randomUUID();
  await prisma.transaction.create({data:{id:tx,companyId:C,time:'12:00',date:'2026-11-22',timestamp:closedUtc??new Date(),type:'Venta (Mesa)',description:'Venta',amount,paymentMethod:method,orderId:id,ticketNumber:ticket,clientOpId:randomUUID()}});
  await prisma.operationAudit.create({data:{id:randomUUID(),actorUserId:'emi-cajero',deviceId:'d',companyId:C,action:'cobrar_mesa',entityId:tx}});}
 return id;
}
try{
 await prisma.company.create({data:{id:C,name:C,tradeName:'EL TAYTA',ruc:'20000000021',specialty:'',themeColor:'',accentColor:'',badgeText:'',address:''}});
 await prisma.user.create({data:{id:'emi-cajero',name:'JOSE LUIS',role:'Cajero',companyId:C,assignedCompanyId:C,pinHash:'not-a-real-hash',terminal:'Test'}});
 const profile=fiscalProductionProfileSchema.parse({mode:'production',ruc:'20000000021',name:'EMISOR PRODUCCION PRUEBA SAC',tradeName:'EL TAYTA',address:'AV. PRUEBA 1',ubigeo:'200501',establishment:'0000',
  invoiceSeries:'FF02',receiptSeries:'BF02',invoiceCreditSeries:'FC02',receiptCreditSeries:'BC02',firstNumbers:{invoice:1,receipt:101,invoiceCredit:1,receiptCredit:1},rateBasisPoints:1050,effectiveFrom:'2020-01-01',effectiveTo:'2099-12-31'});

 // Venta anterior a la activación: la emitió el sistema anterior; nunca se toma.
 const before=await sale('A',[{name:'GUARANA 500ML',price:3,quantity:1}],minutes(-60),[['Efectivo',3]]);
 const saved=await saveFiscalProductionProfile(C,profile,0,actor);
 // Perfil guardado pero apagado: no emite.
 assert.deepEqual(await runEmissionSweep(minutes(10)),{prepared:0,pending:0});
 await rejectsWith(prepareProductionDocument(C,{orderId:before}),'FISCAL_PRODUCTION_INACTIVE');
 await setFiscalProductionEnabled(C,true,saved.version,actor);
 await rejectsWith(prepareProductionDocument(C,{orderId:before}),'FISCAL_BEFORE_ACTIVATION');

 // Ventas posteriores
 const anonymous=await sale('B',[{name:'1/2 POLLO - DELIVERY',price:38,quantity:1},{name:'1/4 POLLO - DELIVERY',price:21,quantity:1}],minutes(1),[['POS OPENPAY',40],['Efectivo',19]]);
 const invoice=await sale('C',[{name:'PARRILLA MEDIANA',price:115,quantity:1},{name:'JARRA DE MARACUYA',price:22,quantity:1},{name:'PANQUEQUE + HELADO',price:18,quantity:3}],minutes(1),[['BBVA - TRANSF.',191]]);
 const big=await sale('D',[{name:'PARRILLA FAMILIAR',price:800,quantity:1}],minutes(1),[['Efectivo',800]]);
 const fresh=await sale('F',[{name:'ARROZ BLANCO',price:5,quantity:1}],minutes(8),[['Efectivo',5]]);
 const open=await sale('G',[{name:'ARROZ BLANCO',price:5,quantity:1}],null,[],'por_cobrar');
 // Factura pedida antes del emitir; el cliente se resuelve desde estos datos.
 await saveProductionIntent(C,{orderId:invoice,expectedVersion:0,documentType:'01',recipientName:'CLIENTE DEMO E.I.R.L.',recipientId:'20000000002',recipientAddress:'PAITA'},actor);
 await rejectsWith(saveProductionIntent(C,{orderId:invoice,expectedVersion:0,documentType:'03',recipientName:'X',recipientId:'12345678',recipientAddress:''},actor),'VERSION_CONFLICT');

 // Cuentas por comensal: factura con RUC, boleta sin datos y una cuenta sin saldar.
 const split=await sale('E',[{name:'CEVICHE',price:30,quantity:2},{name:'CHICHA',price:10,quantity:1}],minutes(2),[],'por_cobrar');
 const items=await prisma.orderItem.findMany({where:{orderId:split}});
 const ceviche=items.find(i=>i.name==='CEVICHE')!,chicha=items.find(i=>i.name==='CHICHA')!;
 const bill=async(ticket:string,documentType:string,recipient:[string|null,string|null],lines:[string,number][],status:string,closedUtc:Date|null)=>{const id=randomUUID();
  const total=lines.reduce((s,[itemId,q])=>s+Number(items.find(i=>i.id===itemId)!.price)*q,0);
  await prisma.dinerBill.create({data:{id,orderId:split,companyId:C,ticketNumber:ticket,label:ticket,documentType,recipientName:recipient[0],recipientId:recipient[1],total,status,closedUtc,items:{create:lines.map(([orderItemId,quantity])=>({id:randomUUID(),orderItemId,quantity}))}}});
  if(status==='pagada'){const tx=randomUUID();await prisma.transaction.create({data:{id:tx,companyId:C,time:'12:00',date:'2026-11-22',timestamp:closedUtc!,type:'Venta (Mesa)',description:'Abono',amount:total,paymentMethod:'BCP - YAPE - TRANSF.',orderId:split,dinerBillId:id,ticketNumber:ticket,clientOpId:randomUUID()}});
   await prisma.operationAudit.create({data:{id:randomUUID(),actorUserId:'emi-cajero',deviceId:'d',companyId:C,action:'abonar_cuenta',entityId:tx}});}
  return id;};
 const billInvoice=await bill('E-1','factura',['EMPRESA COMENSAL SAC','20000000003'],[[ceviche.id,1]],'pagada',minutes(2));
 const billTicket=await bill('E-2','ticket',[null,null],[[ceviche.id,1]],'pagada',minutes(2));
 const billOpen=await bill('E-3','boleta',['ANA','12345678'],[[chicha.id,1]],'pendiente',null);

 // Ciclo 10 minutos después: emite lo que pasó el margen; espera la venta reciente; deja pendiente la boleta sin DNI.
 const sweepAt=minutes(10);
 const first=await runEmissionSweep(sweepAt);
 assert.equal(first.prepared,4,'B, C, E-1 y E-2');
 assert.equal(first.pending,1,'D sin DNI');
 const docs=await listProductionDocuments(C);
 const bySource=new Map(docs.map(d=>[d.billId??d.orderId,d]));
 assert.equal(bySource.get(before),undefined);
 assert.equal(bySource.get(fresh),undefined,'margen tras el cobro');
 assert.equal(bySource.get(open),undefined);
 assert.equal(bySource.get(billOpen),undefined);
 assert.equal(bySource.get(split),undefined,'la venta con cuentas no emite a nivel de comanda');
 assert.deepEqual([bySource.get(anonymous)!.documentType,bySource.get(invoice)!.documentType,bySource.get(billInvoice)!.documentType,bySource.get(billTicket)!.documentType],['03','01','01','03']);
 assert.deepEqual(docs.map(d=>d.number).sort(),['BF02-101','BF02-102','FF02-1','FF02-2']);
 assert.ok(docs.every(d=>d.state==='prepared'));

 const snap=async(id:string)=>JSON.parse((await prisma.fiscalDocument.findFirstOrThrow({where:{OR:[{billId:id},{orderId:id,billId:null}]}})).snapshot) as FiscalSnapshot;
 const b=await snap(anonymous);
 assert.equal(b.mode,'production');
 assert.deepEqual(b.recipient,{name:'CLIENTES VARIOS',id:'00000000',address:''});
 assert.deepEqual([b.calculation.baseCents,b.calculation.taxCents,b.calculation.totalCents],[5339,561,5900]);
 assert.equal(b.cashier,'JOSE LUIS');
 assert.deepEqual(b.payments,[{method:'POS OPENPAY',amountCents:4000},{method:'Efectivo',amountCents:1900}]);
 assert.match(b.time!,/^\d{2}:\d{2}:\d{2}$/);
 const xml=fiscalUnsignedXml(b);
 assert.match(xml,/CINCUENTA Y NUEVE CON 00\/100 SOLES/);
 assert.doesNotMatch(xml,/DOCUMENTO DE PRUEBA/);
 const f=await snap(invoice);
 assert.deepEqual(f.recipient,{name:'CLIENTE DEMO E.I.R.L.',id:'20000000002',address:'PAITA'});
 assert.deepEqual([f.calculation.baseCents,f.calculation.taxCents],[17285,1815]);
 const e1=await snap(billInvoice);
 assert.deepEqual([e1.recipient.id,e1.source.ticketNumber,e1.calculation.totalCents],['20000000003','E-1',3000]);
 assert.deepEqual(e1.payments,[{method:'BCP - YAPE - TRANSF.',amountCents:3000}]);

 // Pendientes con motivo; completar el DNI destraba la emisión.
 const pending=await pendingProductionSources(C,sweepAt);
 assert.deepEqual(pending.map(p=>[p.orderId,p.code]).sort(),[[big,'FISCAL_RECIPIENT_REQUIRED'],[fresh,'WAITING']].sort());
 await saveProductionIntent(C,{orderId:big,expectedVersion:0,documentType:'03',recipientName:'CLIENTE CON DNI',recipientId:'12345678',recipientAddress:''},actor);
 const status=await productionSourceStatus(C,{orderId:big});
 assert.equal(status.paid,true);assert.equal(status.document,null);assert.equal(status.expected.id,'12345678');

 // Emisión manual concurrente e idempotente.
 const manual=await Promise.all([1,2,3].map(()=>prepareProductionDocument(C,{orderId:big},actor)));
 assert.equal(new Set(manual.map(d=>d.id)).size,1);
 assert.equal(manual[0].number,'BF02-103');
 await rejectsWith(saveProductionIntent(C,{orderId:big,expectedVersion:1,documentType:'03',recipientName:'OTRO',recipientId:'87654321',recipientAddress:''},actor),'FISCAL_SOURCE_EXISTS');
 await rejectsWith(prepareProductionDocument(C,{orderId:open}),'FISCAL_SOURCE_NOT_PAID');
 await rejectsWith(prepareProductionDocument(C,{orderId:split,billId:billOpen}),'FISCAL_SOURCE_NOT_PAID');

 // Siguientes ciclos: solo la venta que cumplió el margen; nada se duplica.
 const second=await runEmissionSweep(minutes(40));
 assert.deepEqual(second,{prepared:1,pending:0});
 assert.deepEqual(await runEmissionSweep(minutes(41)),{prepared:0,pending:0});
 assert.equal(await prisma.fiscalDocument.count({where:{companyId:C}}),6);
 assert.equal(await prisma.operationAudit.count({where:{companyId:C,action:'preparar_comprobante'}}),6);

 // Servidor apagado: el ciclo no hace nada y las rutas de servicio se niegan.
 delete process.env.FISCAL_PROD_ENABLED;
 assert.deepEqual(await runEmissionSweep(minutes(60)),{prepared:0,pending:0});
 await rejectsWith(prepareProductionDocument(C,{orderId:fresh}),'FISCAL_PRODUCTION_DISABLED');
 // Los cobros no se alteraron.
 assert.equal(await prisma.transaction.count({where:{companyId:C}}),8);
 assert.equal((await prisma.order.findUniqueOrThrow({where:{id:anonymous}})).status,'cobrado');
 console.log('PASS fiscal emisión SQL: solo cobros posteriores a la activación, margen, clientes varios, factura por datos previos y por cuenta, medios de pago y cajero, pendientes con motivo, idempotencia y apagado.');
}finally{
 delete process.env.FISCAL_PROD_ENABLED;delete process.env.FISCAL_EMISSION_GRACE_SECONDS;
 await prisma.$disconnect();
}
