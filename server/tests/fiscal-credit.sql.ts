// Nota de crédito de producción y reemisión corregida. Base efímera; no contacta a SUNAT.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prisma} from '../src/lib/prisma.js';
import {fiscalProductionProfileSchema,saveFiscalProductionProfile,setFiscalProductionEnabled} from '../src/services/fiscal-production.service.js';
import {prepareProductionDocument,productionSourceStatus,runEmissionSweep,saveProductionIntent} from '../src/services/fiscal-emission.service.js';
import {correctProductionDocument,prepareProductionCreditNote} from '../src/services/fiscal-credit.service.js';
import {fiscalUnsignedXml,type FiscalSnapshot} from '../src/lib/fiscal-artifacts.js';
import {fiscalRepresentation} from '../src/lib/fiscal-representation.js';
assert.match(process.env.USER_TEST_DATABASE??'',/^tayta_users_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL?.includes(';database='+process.env.USER_TEST_DATABASE));
const actor={userId:'nc-admin',deviceId:'test-device'};
const C='nc-tayta',OTHER='nc-otra';
const code=(e:unknown)=>(e as {code?:string}).code;
const rejectsWith=async(p:Promise<unknown>,expected:string)=>{await assert.rejects(p,(e:unknown)=>{assert.equal(code(e),expected);return true;});};
process.env.FISCAL_PROD_ENABLED='true';
process.env.FISCAL_EMISSION_GRACE_SECONDS='0';
async function sale(ticket:string,price:number){
 const id=randomUUID();
 await prisma.order.create({data:{id,companyId:C,ticketNumber:ticket,zone:'Salón',waiter:'Mozo',createdAt:'12:00',subtotal:0,igv:0,total:price,status:'cobrado',closedUtc:new Date(Date.now()+1000),clientOpId:randomUUID(),
  items:{create:[{id:randomUUID(),name:'PARRILLA MEDIANA',price,quantity:1,status:'servido',addedAt:'12:00'}]}}});
 await prisma.transaction.create({data:{id:randomUUID(),companyId:C,time:'12:00',date:'2026-11-22',timestamp:new Date(),type:'Venta (Mesa)',description:'Venta',amount:price,paymentMethod:'Efectivo',orderId:id,ticketNumber:ticket,clientOpId:randomUUID()}});
 return id;
}
const snap=async(id:string)=>JSON.parse((await prisma.fiscalDocument.findUniqueOrThrow({where:{id}})).snapshot) as FiscalSnapshot;
const factura={documentType:'01' as const,recipientId:'20000000002',recipientName:'CLIENTE DEMO E.I.R.L.',recipientAddress:'PAITA'};
try{
 for(const [id,ruc] of [[C,'20000000031'],[OTHER,'20000000032']])await prisma.company.create({data:{id,name:id,tradeName:'EL TAYTA',ruc,specialty:'',themeColor:'',accentColor:'',badgeText:'',address:''}});
 const profile=fiscalProductionProfileSchema.parse({mode:'production',ruc:'20000000031',name:'EMISOR NC PRUEBA SAC',tradeName:'EL TAYTA',address:'AV. PRUEBA 1',ubigeo:'200501',establishment:'0000',
  invoiceSeries:'FF02',receiptSeries:'BF02',invoiceCreditSeries:'FC02',receiptCreditSeries:'BC02',firstNumbers:{invoice:1,receipt:1,invoiceCredit:1,receiptCredit:1},rateBasisPoints:1050,effectiveFrom:'2020-01-01',effectiveTo:'2099-12-31'});
 const saved=await saveFiscalProductionProfile(C,profile,0,actor);
 await setFiscalProductionEnabled(C,true,saved.version,actor);

 // Caso típico: salió boleta a «clientes varios» y el cliente pide factura.
 const a=await sale('A',191);
 const boleta=await prepareProductionDocument(C,{orderId:a});
 assert.equal(boleta.number,'BF02-1');
 await rejectsWith(saveProductionIntent(C,{orderId:a,expectedVersion:0,...factura},actor),'FISCAL_SOURCE_EXISTS');
 const key=randomUUID();
 const input={reasonCode:'01' as const,reason:'CLIENTE SOLICITA FACTURA',requestKey:key,recipient:factura};
 await rejectsWith(correctProductionDocument(C,boleta.id,{...input,reasonCode:'02'},actor),'FISCAL_REFERENCE_INVALID');
 // Reintentos concurrentes con la misma clave: una sola nota y un solo comprobante nuevo.
 const results=await Promise.all([1,2,3].map(()=>correctProductionDocument(C,boleta.id,input,actor)));
 assert.equal(new Set(results.map(r=>r.creditNote!.id)).size,1);
 assert.equal(new Set(results.map(r=>r.document!.id)).size,1);
 const {creditNote,document}=results[0];
 assert.deepEqual([creditNote!.number,creditNote!.documentType,creditNote!.referenceId,creditNote!.totalCents,creditNote!.state],['BC02-1','07',boleta.id,19100,'prepared']);
 assert.deepEqual([document!.number,document!.documentType,document!.totalCents],['FF02-1','01',19100]);
 await rejectsWith(correctProductionDocument(C,boleta.id,{...input,reason:'OTRO MOTIVO DISTINTO'},actor),'FISCAL_REQUEST_CONFLICT');
 await rejectsWith(correctProductionDocument(C,boleta.id,{...input,requestKey:randomUUID()},actor),'FISCAL_NOT_CURRENT');

 const nc=await snap(creditNote!.id);
 assert.equal(nc.mode,'production');
 assert.deepEqual(nc.reference,{id:boleta.id,number:'BF02-1',documentType:'03',reasonCode:'01',reason:'CLIENTE SOLICITA FACTURA'});
 assert.deepEqual(nc.recipient,{name:'CLIENTES VARIOS',id:'00000000',address:''},'la nota repite el receptor del original');
 assert.equal(nc.payments,undefined);
 const xml=fiscalUnsignedXml(nc);
 assert.match(xml,/^<\?xml[^>]*><CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"/);
 assert.match(xml,/<cac:DiscrepancyResponse><cbc:ReferenceID>BF02-1<\/cbc:ReferenceID><cbc:ResponseCode>01<\/cbc:ResponseCode>/);
 assert.match(xml,/<cbc:DocumentTypeCode>03<\/cbc:DocumentTypeCode>/);
 assert.match(xml,/<cbc:CreditedQuantity unitCode="NIU">1<\/cbc:CreditedQuantity>/);
 assert.match(xml,/CIENTO NOVENTA Y UNO CON 00\/100 SOLES/);
 assert.doesNotMatch(xml,/InvoiceTypeCode|PaymentTerms|DOCUMENTO DE PRUEBA/);
 const printed=fiscalRepresentation(nc,{digest:'abc='});
 assert.equal(printed.reference?.number,'BF02-1');
 const f=await snap(document!.id);
 assert.deepEqual(f.recipient,{name:'CLIENTE DEMO E.I.R.L.',id:'20000000002',address:'PAITA'});
 assert.deepEqual([f.calculation.baseCents,f.calculation.taxCents],[17285,1815]);
 assert.deepEqual(f.payments,[{method:'Efectivo',amountCents:19100}],'la reemisión conserva los medios de pago');

 // La pantalla muestra el comprobante vigente y la emisión automática no duplica.
 const status=await productionSourceStatus(C,{orderId:a});
 assert.equal(status.document?.number,'FF02-1');
 assert.equal(status.creditNote,null);
 assert.equal((await prepareProductionDocument(C,{orderId:a})).id,document!.id);
 assert.deepEqual(await runEmissionSweep(new Date(Date.now()+60000)),{prepared:0,pending:0});

 // RUC equivocado en la factura: segunda corrección con motivo 02.
 await rejectsWith(correctProductionDocument(C,document!.id,{...input,requestKey:randomUUID()},actor),'FISCAL_NO_CHANGE');
 const second=await correctProductionDocument(C,document!.id,{reasonCode:'02',reason:'RUC DIGITADO CON ERROR',requestKey:randomUUID(),recipient:{...factura,recipientId:'20000000003',recipientName:'CLIENTE CORRECTO SAC'}},actor);
 assert.deepEqual([second.creditNote!.number,second.document!.number],['FC02-1','FF02-2']);
 assert.equal((await productionSourceStatus(C,{orderId:a})).document?.number,'FF02-2');

 // Anulación sin reemplazo (solo administrador) y reemisión posterior sin nueva nota.
 const b=await sale('B',59);
 const other=await prepareProductionDocument(C,{orderId:b});
 const annulKey=randomUUID();
 const annul=await prepareProductionCreditNote(C,other.id,{reasonCode:'06',reason:'DEVOLUCION TOTAL DEL PEDIDO',requestKey:annulKey},actor);
 assert.deepEqual([annul.creditNote.number,annul.document],['BC02-2',null]);
 assert.equal((await prepareProductionCreditNote(C,other.id,{reasonCode:'06',reason:'DEVOLUCION TOTAL DEL PEDIDO',requestKey:annulKey},actor)).creditNote.id,annul.creditNote.id);
 await rejectsWith(prepareProductionCreditNote(C,other.id,{reasonCode:'01',reason:'SEGUNDA ANULACION',requestKey:randomUUID()},actor),'FISCAL_SOURCE_EXISTS');
 const annulled=await productionSourceStatus(C,{orderId:b});
 assert.equal(annulled.creditNote?.number,'BC02-2');
 const reissue=await correctProductionDocument(C,other.id,{reasonCode:'01',reason:'SE EMITE NUEVAMENTE',requestKey:randomUUID(),recipient:{documentType:'03',recipientId:'00000000',recipientName:'CLIENTES VARIOS',recipientAddress:''}},actor);
 assert.equal(reissue.creditNote,null);
 assert.equal(reissue.document!.number,'BF02-3');

 // Rechazado por SUNAT: no lleva nota; se corrige emitiendo uno nuevo.
 const c=await sale('C',30);
 const rejected=await prepareProductionDocument(C,{orderId:c});
 await prisma.fiscalDocument.update({where:{id:rejected.id},data:{state:'rejected'}});
 await rejectsWith(prepareProductionCreditNote(C,rejected.id,{reasonCode:'01',reason:'NO CORRESPONDE',requestKey:randomUUID()},actor),'FISCAL_REFERENCE_INVALID');
 const fixed=await correctProductionDocument(C,rejected.id,{reasonCode:'01',reason:'CORREGIDO TRAS RECHAZO',requestKey:randomUUID(),recipient:{documentType:'03',recipientId:'12345678',recipientName:'ANA',recipientAddress:''}},actor);
 assert.deepEqual([fixed.creditNote,fixed.document!.number],[null,'BF02-5']);

 // Aislamiento por empresa.
 await rejectsWith(prepareProductionCreditNote(OTHER,boleta.id,{reasonCode:'01',reason:'OTRA EMPRESA',requestKey:randomUUID()},actor),'NOT_FOUND');

 // Totales: 5 comprobantes de venta reemplazados o vigentes + 3 notas, auditados; la venta y la caja no cambian.
 assert.equal(await prisma.fiscalDocument.count({where:{companyId:C,documentType:'07'}}),3);
 assert.equal(await prisma.operationAudit.count({where:{companyId:C,action:'preparar_nota_credito'}}),3);
 assert.equal(await prisma.operationAudit.count({where:{companyId:C,action:'corregir_comprobante'}}),4);
 assert.equal((await prisma.order.findUniqueOrThrow({where:{id:a}})).status,'cobrado');
 assert.equal(await prisma.transaction.count({where:{companyId:C}}),3);
 console.log('PASS fiscal nota de crédito SQL: corrección boleta→factura y RUC, anulación sin reemplazo, reemisión, rechazado sin nota, idempotencia, concurrencia y aislamiento.');
}finally{
 delete process.env.FISCAL_PROD_ENABLED;delete process.env.FISCAL_EMISSION_GRACE_SECONDS;
 await prisma.$disconnect();
}
