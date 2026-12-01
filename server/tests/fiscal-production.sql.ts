// Perfil, interruptores y numeración de producción. Base efímera; no contacta a SUNAT.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prisma} from '../src/lib/prisma.js';
import {
 fiscalProductionProfileSchema,fiscalProductionStatus,getFiscalProductionProfile,reserveFiscalProductionNumber,
 saveFiscalProductionProfile,setFiscalProductionEnabled,type FiscalProductionProfileInput,
} from '../src/services/fiscal-production.service.js';
assert.match(process.env.USER_TEST_DATABASE??'',/^tayta_users_test_[a-f0-9]{32}$/);
assert.ok(process.env.DATABASE_URL?.includes(';database='+process.env.USER_TEST_DATABASE));
const actor={userId:'tester',deviceId:'test-device'};
const code=(e:unknown)=>(e as {code?:string}).code;
const rejectsWith=async(p:Promise<unknown>,expected:string)=>{await assert.rejects(p,(e:unknown)=>{assert.equal(code(e),expected);return true;});};
const base:FiscalProductionProfileInput=fiscalProductionProfileSchema.parse({mode:'production',ruc:'20000000011',name:'EMISOR PRODUCCION PRUEBA SAC',tradeName:'PRUEBA',address:'AV. PRUEBA 1',ubigeo:'200501',establishment:'0000',
 invoiceSeries:'FF02',receiptSeries:'BF02',invoiceCreditSeries:'FC02',receiptCreditSeries:'BC02',firstNumbers:{invoice:1,receipt:101,invoiceCredit:1,receiptCredit:1},rateBasisPoints:1050,effectiveFrom:'2020-01-01',effectiveTo:'2099-12-31'});
try {
 for(const [id,ruc] of [['prod-tayta','20000000011'],['prod-sabroso','20000000012']])await prisma.company.create({data:{id,name:id,tradeName:id,ruc,specialty:'',themeColor:'',accentColor:'',badgeText:'',address:''}});

 // Servidor apagado: nada se guarda y el estado lo informa.
 delete process.env.FISCAL_PROD_ENABLED;
 await rejectsWith(saveFiscalProductionProfile('prod-tayta',base,0,actor),'FISCAL_PRODUCTION_DISABLED');
 assert.deepEqual(await fiscalProductionStatus('prod-tayta'),{serverEnabled:false,companyEnabled:false,configured:false});
 assert.equal(await prisma.fiscalProductionProfile.count(),0);

 process.env.FISCAL_PROD_ENABLED='true';
 assert.equal(base.signatureAlgorithm,'rsa-sha256');
 assert.equal(fiscalProductionProfileSchema.safeParse({...base,receiptCreditSeries:'BF02'}).success,false,'series repetidas');
 assert.equal(fiscalProductionProfileSchema.safeParse({...base,invoiceSeries:'BF09'}).success,false,'factura con serie B');
 await rejectsWith(saveFiscalProductionProfile('prod-tayta',{...base,ruc:'20000000012'},0,actor),'FISCAL_RUC_MISMATCH');
 // Fallo de auditoría: revierte la configuración completa.
 await assert.rejects(saveFiscalProductionProfile('prod-tayta',base,0,{...actor,userId:'x'.repeat(100)}));
 assert.equal(await prisma.fiscalProductionProfile.count(),0);

 const saved=await saveFiscalProductionProfile('prod-tayta',base,0,actor);
 assert.deepEqual([saved.version,saved.enabled],[1,false],'se guarda apagado');
 await rejectsWith(saveFiscalProductionProfile('prod-tayta',base,0,actor),'VERSION_CONFLICT');
 assert.deepEqual(await fiscalProductionStatus('prod-tayta'),{serverEnabled:true,companyEnabled:false,configured:true});
 assert.deepEqual(await fiscalProductionStatus('prod-sabroso'),{serverEnabled:true,companyEnabled:false,configured:false});
 await rejectsWith(setFiscalProductionEnabled('prod-sabroso',true,0,actor),'FISCAL_PROFILE_REQUIRED');

 // Tasa fuera de vigencia: no se activa.
 const expired=await saveFiscalProductionProfile('prod-tayta',{...base,effectiveFrom:'2020-01-01',effectiveTo:'2020-12-31'},1,actor);
 await rejectsWith(setFiscalProductionEnabled('prod-tayta',true,expired.version,actor),'FISCAL_PROFILE_EXPIRED');
 const current=await saveFiscalProductionProfile('prod-tayta',base,expired.version,actor);
 const on=await setFiscalProductionEnabled('prod-tayta',true,current.version,actor);
 assert.equal(on.enabled,true);
 assert.equal((await fiscalProductionStatus('prod-tayta')).companyEnabled,true);
 assert.equal((await setFiscalProductionEnabled('prod-tayta',true,on.version,actor)).version,on.version,'activar dos veces no cambia versión');

 // Numeración concurrente: sin huecos ni duplicados, desde el correlativo inicial y separada de pruebas.
 const reserve=(kind:'invoice'|'receipt')=>prisma.$transaction(async tx=>{await tx.$queryRaw`SELECT id FROM empresas WITH (UPDLOCK,HOLDLOCK) WHERE id=${'prod-tayta'}`;return reserveFiscalProductionNumber(tx,'prod-tayta',base,kind);},{timeout:30000});
 const receipts=await Promise.all(Array.from({length:10},()=>reserve('receipt')));
 assert.deepEqual([...receipts].sort((a,b)=>Number(a.split('-')[1])-Number(b.split('-')[1])),Array.from({length:10},(_,i)=>`BF02-${101+i}`));
 assert.equal(await reserve('invoice'),'FF02-1');
 assert.equal(await prisma.numberingSequence.count({where:{companyId:'prod-tayta',entity:{startsWith:'fiscal-test:'}}}),0);

 // Después del primer comprobante: series y correlativos quedan fijos; datos de contacto sí cambian.
 const order=await prisma.order.create({data:{id:randomUUID(),companyId:'prod-tayta',ticketNumber:'P-1',zone:'Prueba',waiter:'Prueba',createdAt:'00:00',subtotal:2.71,igv:0.29,total:3,status:'cobrado',clientOpId:randomUUID()}});
 await prisma.fiscalDocument.create({data:{id:randomUUID(),companyId:'prod-tayta',orderId:order.id,sourceKey:`order:${order.id}`,requestKey:randomUUID(),requestHash:'0'.repeat(64),number:'FF02-1',documentType:'01',issueDate:'2026-11-22',totalCents:300n,snapshot:'{}'}});
 await assert.rejects(prisma.fiscalDocument.create({data:{id:randomUUID(),companyId:'prod-tayta',orderId:order.id,sourceKey:'otro',requestKey:randomUUID(),requestHash:'0'.repeat(64),number:'FF02-1',documentType:'01',issueDate:'2026-11-22',totalCents:300n,snapshot:'{}'}}),'número duplicado');
 const view=await getFiscalProductionProfile('prod-tayta');
 assert.equal(view.documentsIssued,1);
 await rejectsWith(saveFiscalProductionProfile('prod-tayta',{...base,receiptSeries:'BF03'},view.version,actor),'FISCAL_PROFILE_LOCKED');
 await rejectsWith(saveFiscalProductionProfile('prod-tayta',{...base,firstNumbers:{...base.firstNumbers,invoice:5}},view.version,actor),'FISCAL_PROFILE_LOCKED');
 const contact=await saveFiscalProductionProfile('prod-tayta',{...base,phone:'917877253'},view.version,actor);
 assert.equal(contact.profile.phone,'917877253');
 assert.equal((await getFiscalProductionProfile('prod-tayta')).enabled,true,'editar contacto no apaga la emisión');

 const off=await setFiscalProductionEnabled('prod-tayta',false,contact.version,actor);
 assert.equal(off.enabled,false);
 const audits=await prisma.operationAudit.findMany({where:{companyId:'prod-tayta'},select:{action:true}});
 for(const action of ['configurar_fiscal_produccion','activar_fiscal_produccion','desactivar_fiscal_produccion'])assert.ok(audits.some(a=>a.action===action),action);
 console.log('PASS fiscal producción SQL: interruptores, RUC, versiones, vigencia, numeración concurrente, bloqueo de series y auditoría.');
} finally {
 delete process.env.FISCAL_PROD_ENABLED;
 await prisma.$disconnect();
}
