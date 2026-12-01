import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fiscalPdf,fiscalRepresentation,FISCAL_CONSULTATION_URL} from '../src/lib/fiscal-representation.js';
import {calculateFiscalLines} from '../src/lib/fiscal-document.js';
import type {FiscalSnapshot} from '../src/lib/fiscal-artifacts.js';

const emitter={mode:'test' as const,ruc:'20000000001',name:'EMISOR PRUEBA SAC',tradeName:'PRUEBA',phone:'900000000',address:'AV. PRUEBA 1',ubigeo:'200501',establishment:'0000',invoiceSeries:'FF02',receiptSeries:'BF02',rateBasisPoints:1050,effectiveFrom:'2026-01-01',effectiveTo:'2026-12-31'};
const invoice:FiscalSnapshot={mode:'production',date:'2026-11-01',time:'01:31:47',number:'FF02-1038',documentType:'01',profileVersion:1,emitter,cashier:'CAJERO',payments:[{method:'BBVA - TRANSF.',amountCents:19100}],
 recipient:{name:'CLIENTE EIRL',id:'20000000002',address:'PAITA'},
 calculation:calculateFiscalLines([{description:'PARRILLA MEDIANA',quantity:1,unitPriceCents:11500,code:'PL0049'},{description:'JARRA',quantity:1,unitPriceCents:2200},{description:'PANQUEQUE',quantity:3,unitPriceCents:1800}],1050),
 source:{orderId:'o',billId:null,ticketNumber:'T-1'}};
const receipt:FiscalSnapshot={...invoice,number:'BF02-7',documentType:'03',recipient:{name:'CLIENTES VARIOS',id:'00000000',address:''},calculation:calculateFiscalLines([{description:'GUARANA 500ML',quantity:1,unitPriceCents:300}],1050)};
const digest='SBPcnWbKRgKQWH/Qg5WS03pu10o=';
const mediaBox=(pdf:Buffer)=>/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString('latin1'))!.slice(1).map(Number);

test('representación impresa de producción: datos, letras, QR y valor unitario como el sistema anterior',()=>{
 const r=fiscalRepresentation(invoice,{digest});
 assert.equal(r.test,false);
 assert.equal(r.title,'FACTURA ELECTRÓNICA');
 assert.equal(r.number,'FF02-001038');
 assert.equal(r.date,'01/11/2026');
 assert.deepEqual([r.base,r.tax,r.total,r.rate],['172.85','18.15','191.00','10.5%']);
 assert.equal(r.words,'CIENTO NOVENTA Y UNO CON 00/100 SOLES');
 assert.deepEqual(r.lines[0],{quantity:1,description:'PARRILLA MEDIANA',code:'PL0049',unitValue:'104.072',unitPrice:'115.000',base:'104.07',total:'115.00'});
 assert.equal(r.qr,`20000000001|01|FF02|1038|18.15|191.00|2026-11-01|6|20000000002|${digest}|`);
 assert.equal(r.consultationUrl,FISCAL_CONSULTATION_URL);
 assert.match(r.legend,/^Representación impresa de la FACTURA ELECTRÓNICA/);
 const b=fiscalRepresentation(receipt,{digest});
 assert.equal(b.title,'BOLETA DE VENTA ELECTRÓNICA');
 assert.equal(b.recipient.anonymous,true);
 assert.equal(b.qr,`20000000001|03|BF02|7|0.29|3.00|2026-11-01|1|00000000|${digest}|`);
});

test('producción exige documento firmado; prueba lo marca sin validez y sin enlace de consulta',()=>{
 assert.throws(()=>fiscalRepresentation(invoice));
 const t=fiscalRepresentation({...invoice,mode:'test'},{state:'accepted'});
 assert.equal(t.test,true);
 assert.equal(t.consultationUrl,undefined);
 assert.equal(t.qr,undefined);
 assert.equal(t.state,'Aceptado en beta');
 assert.match(t.legend,/SIN VALIDEZ TRIBUTARIA/);
});

test('PDF de ticket mide 80 mm y su largo crece con el detalle; A4 estándar',async()=>{
 const small=await fiscalPdf(receipt,'ticket',{digest});
 const many={...invoice,calculation:calculateFiscalLines(Array.from({length:25},(_,i)=>({description:`PRODUCTO ${i}`,quantity:1,unitPriceCents:1000})),1050),payments:[]};
 const large=await fiscalPdf(many,'ticket',{digest});
 assert.equal(small.subarray(0,4).toString(),'%PDF');
 const [w1,h1]=mediaBox(small),[w2,h2]=mediaBox(large);
 assert.ok(Math.abs(w1-226.77)<0.01&&Math.abs(w2-226.77)<0.01,'ancho 80 mm');
 assert.ok(h2>h1+200,'el largo se ajusta al contenido');
 const a4=await fiscalPdf(invoice,'a4',{digest});
 assert.deepEqual(mediaBox(a4).map(Math.round),[595,842]);
 const longA4=await fiscalPdf({...many,calculation:calculateFiscalLines(Array.from({length:60},(_,i)=>({description:`PRODUCTO ${i}`,quantity:1,unitPriceCents:1000})),1050)},'a4',{digest});
 assert.ok((longA4.toString('latin1').match(/\/Type \/Page\b/g)??[]).length>=2,'detalle largo continúa en otra página');
});
