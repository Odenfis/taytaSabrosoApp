import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {amountInWords,fiscalDigestValue,fiscalQrPayload,limaDateTime} from '../src/lib/fiscal-text.js';
import {fiscalUnsignedXml,type FiscalSnapshot} from '../src/lib/fiscal-artifacts.js';
import {calculateFiscalLines} from '../src/lib/fiscal-document.js';
import {signFiscalTestXml} from '../src/lib/fiscal-signature.js';
import {validateFiscalXml} from '../src/lib/fiscal-validation.js';

test('monto en letras igual al formato de la leyenda 1000',()=>{
 const cases:[number,string][]=[[19100,'CIENTO NOVENTA Y UNO CON 00/100 SOLES'],[5900,'CINCUENTA Y NUEVE CON 00/100 SOLES'],[300,'TRES CON 00/100 SOLES'],[4300,'CUARENTA Y TRES CON 00/100 SOLES'],
  [0,'CERO CON 00/100 SOLES'],[150,'UNO CON 50/100 SOLES'],[10000,'CIEN CON 00/100 SOLES'],[10100,'CIENTO UNO CON 00/100 SOLES'],[2100,'VEINTIUNO CON 00/100 SOLES'],
  [100000,'MIL CON 00/100 SOLES'],[2100000,'VEINTIUN MIL CON 00/100 SOLES'],[123456789,'UN MILLON DOSCIENTOS TREINTA Y CUATRO MIL QUINIENTOS SESENTA Y SIETE CON 89/100 SOLES'],
  [2100000000,'VEINTIUN MILLONES CON 00/100 SOLES'],[70001,'SETECIENTOS CON 01/100 SOLES']];
 for(const [cents,words] of cases)assert.equal(amountInWords(cents),words);
 for(const bad of [-1,1.5,Number.NaN])assert.throws(()=>amountInWords(bad));
});

test('fecha y hora de emisión en Lima',()=>{
 assert.deepEqual(limaDateTime(new Date('2026-11-02T07:33:48Z')),{date:'2026-11-02',time:'02:33:48'});
 assert.deepEqual(limaDateTime(new Date('2026-11-02T04:39:11Z')),{date:'2026-11-01',time:'23:39:11'});
});

test('QR con formato SUNAT',()=>{
 assert.equal(fiscalQrPayload({ruc:'20613333755',documentType:'03',number:'BF02-7',taxCents:29,totalCents:300,date:'2026-11-02',recipientId:'00000000',digest:'abc='}),'20613333755|03|BF02|7|0.29|3.00|2026-11-02|1|00000000|abc=|');
 assert.throws(()=>fiscalQrPayload({ruc:'1',documentType:'01',number:'X',taxCents:0,totalCents:0,date:'',recipientId:'',digest:''}));
});

const emitter={mode:'test' as const,ruc:'20000000001',name:'EMISOR PRUEBA SAC',tradeName:'PRUEBA',address:'AV. PRUEBA 123',ubigeo:'200501',establishment:'0000',invoiceSeries:'FF02',receiptSeries:'BF02',rateBasisPoints:1050,effectiveFrom:'2026-01-01',effectiveTo:'2026-12-31'};
function snapshot(documentType:'01'|'03',lines:{description:string;quantity:number;unitPriceCents:number;code?:string}[],recipient:{name:string;id:string;address:string},mode:'test'|'production'='production'):FiscalSnapshot{
 return {mode,date:'2026-11-01',time:'01:31:47',number:documentType==='01'?'FF02-1':'BF02-1',documentType,profileVersion:1,emitter,recipient,calculation:calculateFiscalLines(lines,1050),source:{orderId:'o',billId:null,ticketNumber:'T-1'}};
}

test('golden: importes por línea iguales a comprobantes aceptados del sistema anterior; XML firmado válido',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'tayta-golden-'));
 try{
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem'),'-days','1','-subj','/CN=PRUEBA'],{stdio:'ignore'});
  const [key,cert]=await Promise.all([readFile(join(dir,'key.pem'),'utf8'),readFile(join(dir,'cert.pem'),'utf8')]);
  // Factura de referencia (191.00): bases 104.07 / 19.91 / 48.87, IGV 10.93 / 2.09 / 5.13, totales 172.85 + 18.15.
  const invoice=snapshot('01',[{description:'PARRILLA MEDIANA',quantity:1,unitPriceCents:11500,code:'PL0049'},{description:'JARRA DE MARACUYA',quantity:1,unitPriceCents:2200,code:'PL0091'},{description:'PANQUEQUE + HELADO',quantity:3,unitPriceCents:1800,code:'PL0500'}],{name:'CLIENTE EIRL',id:'20000000002',address:'MZA. D LOTE 09 PAITA'});
  const ix=fiscalUnsignedXml(invoice);
  for(const amount of ['104.07','19.91','48.87','10.93','2.09','5.13','172.85','18.15','191.00'])assert.ok(ix.includes(`>${amount}<`),amount);
  assert.match(ix,/<cbc:IssueTime>01:31:47<\/cbc:IssueTime>/);
  assert.match(ix,/<cbc:Note languageLocaleID="1000">CIENTO NOVENTA Y UNO CON 00\/100 SOLES<\/cbc:Note>/);
  assert.match(ix,/<cac:PartyName><cbc:Name>PRUEBA<\/cbc:Name><\/cac:PartyName>/);
  assert.match(ix,/<cac:SellersItemIdentification><cbc:ID>PL0049<\/cbc:ID>/);
  assert.match(ix,/<cbc:Line>MZA. D LOTE 09 PAITA<\/cbc:Line>/);
  assert.doesNotMatch(ix,/DOCUMENTO DE PRUEBA/);
  // Boleta de referencia (59.00) a clientes varios: bases 34.39 / 19.00, IGV 3.61 / 2.00, totales 53.39 + 5.61.
  const receipt=snapshot('03',[{description:'1/2 POLLO - DELIVERY',quantity:1,unitPriceCents:3800},{description:'1/4 POLLO - DELIVERY',quantity:1,unitPriceCents:2100}],{name:'CLIENTES VARIOS',id:'00000000',address:''});
  const rx=fiscalUnsignedXml(receipt);
  for(const amount of ['34.39','19.00','3.61','2.00','53.39','5.61','59.00'])assert.ok(rx.includes(`>${amount}<`),amount);
  assert.match(rx,/<cbc:ID schemeID="1">00000000<\/cbc:ID>/);
  assert.match(fiscalUnsignedXml({...receipt,mode:'test'}),/DOCUMENTO DE PRUEBA/);
  for(const algorithm of ['rsa-sha256','rsa-sha1'] as const)for(const xml of [ix,rx]){
   const signed=signFiscalTestXml(xml,key,cert,new Date(),algorithm);
   await validateFiscalXml(signed);
   assert.match(fiscalDigestValue(signed),/^[A-Za-z0-9+/]+=*$/);
   assert.ok(signed.includes(algorithm==='rsa-sha1'?'xmldsig#rsa-sha1':'xmldsig-more#rsa-sha256'));
  }
 }finally{await rm(dir,{recursive:true,force:true})}
});

test('código de producto inválido se rechaza',()=>{
 assert.throws(()=>calculateFiscalLines([{description:'X',quantity:1,unitPriceCents:100,code:'<mal>'}],1050));
});
