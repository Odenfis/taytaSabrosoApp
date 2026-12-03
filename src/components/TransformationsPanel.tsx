import { portionBalance, proposePortions, equivalentTotal } from '../../server/src/lib/portion-math';
import { NumericInput } from './NumericInput';
import React, { useEffect, useState } from 'react';
import { usePOS } from '../context/POSContext';
import { usePermission } from '../lib/usePermission';
import { apiClient, ApiError } from '../lib/api';
import { btnDanger, btnPrimary, btnQuiet, btnSecondary, cardClass, inputClass, labelClass, segmentClass, segmentGroupClass, BAR_FILLS } from '../lib/uiTone';
import { balanceSegments, estimatedYield, readiness, stockUsage, yieldTone } from '../lib/transformationView';
import { Dialog, EmptyState, Icon, Meter, Notice, Pill } from './ui';
import { BalanceBar, money, ReadinessList, Step, Summary, YieldMeter, type PreviewData } from './transformations/parts';

type Ingredient = { id:string; name:string; unit:string; currentStock:number; costPerUnit:number };
type Output = { insumoId:string; portions:number; equivalentQuantity:number; equivalentUnit:string };
const definition=(value:string)=>JSON.parse(value);
const isLegacy=(value:string)=>definition(value).version!==3;
const parseDefinition=(value:string):Output[]=>{const d=definition(value);return d.version===3?d.outputs:(Array.isArray(d)?d:d.outputs).map((o:{insumoId:string})=>({insumoId:o.insumoId,portions:0,equivalentQuantity:0,equivalentUnit:'g'}));};
const physical=['kg','g','L','ml'];
const unitsFor=(unit:string)=>['L','ml'].includes(unit)?['L','ml']:['kg','g'];
const balanceOf=(quantity:string|number,unit:string,outputs:{quantity:string|number;equivalentQuantity:string|number;equivalentUnit:string}[],waste?:{quantity:string|number;unit:string})=>{try{return portionBalance(quantity,unit,outputs,waste)}catch{return null}};
type Template = { id:string; name:string; sourceId:string; active:boolean; version:number; definition:string };
type Request = {id:string;templateId:string;quantity:number;outputs:{insumoId:string;quantity:number;equivalentQuantity?:number;equivalentUnit?:string}[];definitionVersion?:3;waste?:{quantity:number;unit:string};previewHash?:string};
type Preview = PreviewData;
type Execution = { id:string; snapshot:string;createdAt:string };
const limaTime=(value:string)=>new Date(value).toLocaleString('es-PE',{timeZone:'America/Lima'});
const field=inputClass+' inventory-field mt-1.5';
const small=' !min-h-10 !px-3';
/** Número con hasta 4 decimales para comparar propuestas sin ruido de coma flotante. */
const same=(a:string|number,b:string|number)=>String(a).trim()!==''&&Math.abs(Number(a)-Number(b))<0.00005;

export function TransformationsPanel(){
  const {activeCompanyId,currentUser,sessionDeviceId,offlineState,refreshInventory}=usePOS();
  const can=usePermission();
  if(activeCompanyId==='todas')return <div className="p-5"><EmptyState icon="conversion_path" title="Selecciona una empresa para gestionar sus transformaciones."/></div>;
  return <Panel key={`${activeCompanyId}:${currentUser?.id}:${sessionDeviceId}`} companyId={activeCompanyId} userId={currentUser?.id??''} deviceId={sessionDeviceId??''} online={offlineState.isOnline&&!offlineState.isSimulatedOffline} manage={can('inventory.manage')} refreshInventory={refreshInventory}/>;
}
function Panel({companyId,userId,deviceId,online,manage,refreshInventory}:{key?:string;companyId:string;userId:string;deviceId:string;online:boolean;manage:boolean;refreshInventory:()=>Promise<void>}){
  const base=`/transformations`;
  const scope=`?companyId=${encodeURIComponent(companyId)}`;
  const storageKey=`transformation-pending:${location.origin}:${userId}:${deviceId}:${companyId}`;
  const [templates,setTemplates]=useState<Template[]>([]),[ingredients,setIngredients]=useState<Ingredient[]>([]),[history,setHistory]=useState<Execution[]>([]);
  const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[loading,setLoading]=useState(online),[loadError,setLoadError]=useState(''),[storageBlocked,setStorageBlocked]=useState(false);
  const [mode,setMode]=useState<'execute'|'templates'|'history'>('execute');
  const blank=()=>({id:crypto.randomUUID(),name:'',sourceId:'',active:true,expectedVersion:0,referenceQuantity:1,outputs:[] as Output[]});
  const [form,setForm]=useState(blank),[templateId,setTemplateId]=useState(''),[quantity,setQuantity]=useState(''),[quantities,setQuantities]=useState<Record<string,string>>({}),[edited,setEdited]=useState(false),[deleting,setDeleting]=useState<Template|null>(null);
  const [equivalents,setEquivalents]=useState<Record<string,string>>({}),[equivalentUnits,setEquivalentUnits]=useState<Record<string,string>>({});
  const [waste,setWaste]=useState<{quantity:string;unit:string}|null>(null);
  const [replacement,setReplacement]=useState<{id:string;quantity:string}|null>(null);
  const [inputRevision,setInputRevision]=useState(0);
  const [preview,setPreview]=useState<Preview|null>(null),[request,setRequest]=useState<Request|null>(null),[detail,setDetail]=useState<Preview|null>(null);
  const [pending,setPending]=useState<Request|null>(null),[skip,setSkip]=useState(0),[confirmedAbsent,setConfirmedAbsent]=useState(false);
  const selected=templates.find(t=>t.id===templateId);
  const outputs:Output[]=selected?parseDefinition(selected.definition):[];
  const formSource=ingredients.find(i=>i.id===form.sourceId);
  const formBalance=balanceOf(form.referenceQuantity,formSource?.unit??'kg',form.outputs.map(o=>({...o,quantity:o.portions})));
  const source=ingredients.find(i=>i.id===selected?.sourceId);
  const stockInsufficient=!!source && (Number(source.currentStock)<=0 || (!!quantity && Number(quantity)>Number(source.currentStock)));
  const executionOutputs=outputs.map(o=>({insumoId:o.insumoId,quantity:quantities[o.insumoId]??'',equivalentQuantity:equivalents[o.insumoId]??'',equivalentUnit:equivalentUnits[o.insumoId]??o.equivalentUnit}));
  const balance=balanceOf(quantity,source?.unit??'kg',executionOutputs,waste??undefined);
  const invalidBalance=!balance||balance.difference!==0||balance.calculatedWaste<0||balance.usefulQuantity<=0;
  function replaceProposal(id:string,value:string){
    const t=templates.find(t=>t.id===id);const next:Record<string,string>={};
    const eq:Record<string,string>={};const units:Record<string,string>={};
    if(t&&!isLegacy(t.definition))for(const o of parseDefinition(t.definition)){
      try{next[o.insumoId]=value?String(proposePortions(value,definition(t.definition).referenceQuantity,o.portions)):''}catch{next[o.insumoId]=''}
      eq[o.insumoId]=String(o.equivalentQuantity);units[o.insumoId]=o.equivalentUnit;
    }
    setTemplateId(id);setQuantity(value);setQuantities(next);setEquivalents(eq);setEquivalentUnits(units);setWaste(null);setEdited(false);setReplacement(null);invalidate();
  }
  function changeProposal(id:string,value:string){if(edited||waste){setReplacement({id,quantity:value});setInputRevision(v=>v+1)}else replaceProposal(id,value)}
  useEffect(()=>{try{const raw=localStorage.getItem(storageKey);if(raw)setPending(JSON.parse(raw));}catch{setStorageBlocked(true);setError('No se pudo recuperar la solicitud pendiente. Revisa el historial antes de confirmar otra ejecución.');}},[storageKey]);
  async function load(){
    setLoading(true);setLoadError('');
    try {
    const [t,i,h]=await Promise.all([apiClient.get<Template[]>(base+'/templates'+scope),apiClient.get<Ingredient[]>('/catalogs/insumos'+scope),apiClient.get<Execution[]>(base+'/executions'+scope+`&skip=${skip}`)]);
    setTemplates(t);setIngredients(i);setHistory(h);setLoaded(true);
    } catch(e) {setLoadError(e instanceof Error?e.message:"No se pudieron cargar los datos.");throw e;} finally {setLoading(false)}
  }
  useEffect(()=>{let alive=true;if(online){load().catch(()=>undefined);}return()=>{alive=false}},[companyId,online,skip]);
  async function run(action:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setNotice('');try{await action()}catch(e){setError(e instanceof Error?e.message:'No se pudo completar la operación.')}finally{setBusy(false)}}
  function invalidate(){setPreview(null);setRequest(null)}
  function edit(t:Template){setForm({id:t.id,name:t.name,sourceId:t.sourceId,active:t.active,expectedVersion:t.version,referenceQuantity:definition(t.definition).referenceQuantity??1,outputs:parseDefinition(t.definition)});setMode('templates')}
  const [refreshFailed,setRefreshFailed]=useState(false);
  async function reloadConfirmedInventory(){
    const results=await Promise.allSettled([load(),refreshInventory()]);
    setRefreshFailed(results.some(r=>r.status==='rejected'));
  }
  async function accepted(row:Execution){
    localStorage.removeItem(storageKey);localStorage.removeItem(storageKey+':draft');setPending(null);setConfirmedAbsent(false);setPreview(null);setRequest(null);setQuantity('');setQuantities({});setEquivalents({});setEquivalentUnits({});setWaste(null);setEdited(false);setDetail(JSON.parse(row.snapshot));setNotice('Transformación confirmada. Stock, costos y kardex registrados.');await reloadConfirmedInventory();
  }
  async function recover(){
    if(!pending)return;
    try{await accepted(await apiClient.get<Execution>(base+'/executions/'+pending.id+scope));}
    catch(e){if(e instanceof ApiError&&e.status===404){setConfirmedAbsent(true);setNotice('No se encontró una ejecución confirmada. Puedes reenviar la misma solicitud; no se generará otro identificador.')}else throw e;}
  }
  async function send(body:Request){
    // Persistir ANTES de enviar: una respuesta perdida o recarga conserva la misma identidad.
    localStorage.setItem(storageKey+':draft',body.id);localStorage.setItem(storageKey,JSON.stringify(body));setPending(body);setConfirmedAbsent(false);
    try{await accepted(await apiClient.post<Execution>(base+'/executions'+scope,body));}
    catch(e){
      if(e instanceof ApiError&&[400,403,409].includes(e.status)){
        // La API rechazó la transacción; consultar antes de permitir descartar o recalcular.
        setError(e.message+' Consulta el resultado antes de preparar otra ejecución.');
      }else throw e;
    }
  }
  async function calculate(){
    const executionId=localStorage.getItem(storageKey+':draft')||crypto.randomUUID();localStorage.setItem(storageKey+':draft',executionId);
    const r:Request={id:executionId,templateId,quantity:Number(quantity),definitionVersion:3,outputs:executionOutputs.map(o=>({...o,quantity:Number(o.quantity),equivalentQuantity:Number(o.equivalentQuantity)})),...(waste?{waste:{quantity:Number(waste.quantity),unit:waste.unit}}:{})};
    const p=await apiClient.post<Preview>(base+'/preview'+scope,r);setPreview(p);setRequest({...r,previewHash:p.previewHash});
  }
  async function retryPending(){
    if(!pending)return;
    // Un 404 no garantiza que otra terminal no esté enviando. Mantener la clave para reintentos;
    // el abandono solo se permite si el servidor confirma el rechazo de esta solicitud.
    try{await accepted(await apiClient.post<Execution>(base+'/executions'+scope,pending));}catch(e){if(e instanceof ApiError&&e.status===409&&e.code==='TRANSFORMATION_CONFLICT'){localStorage.removeItem(storageKey);setPending(null);setConfirmedAbsent(false);invalidate();setNotice('Solicitud rechazada. Puedes revisar las cantidades y calcular nuevamente con el mismo identificador.')}else throw e;}
  }
  async function removeTemplate(t:Template){
    await apiClient.post(base+'/templates/'+t.id+'/delete'+scope,{expectedVersion:t.version});if(templateId===t.id){setTemplateId('');setQuantities({});invalidate()}setForm(blank());setDeleting(null);await load();setNotice('Ficha eliminada. El historial se conserva.');
  }
  const choices=(exclude:string[]=[],portion=false)=><><option value="">Seleccionar insumo</option>{ingredients.filter(i=>!exclude.includes(i.id)&&(portion?i.unit==='Porción':physical.includes(i.unit))).map(i=><option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</>;
  const disabled=!loaded||busy||!online||!manage||!!pending||storageBlocked;
  const nameOf=(id:string)=>ingredients.find(i=>i.id===id)?.name;

  // Datos de presentación (no alteran reglas ni envíos).
  const executeView=balanceSegments(Number(quantity)||0,balance,outputs.map(o=>nameOf(o.insumoId)??'Insumo no disponible'));
  const usage=source?stockUsage(quantity,Number(source.currentStock)):null;
  const outputsFilled=executionOutputs.length>0&&executionOutputs.every(o=>String(o.quantity).trim()!==''&&String(o.equivalentQuantity).trim()!=='');
  const checks=readiness({template:!!selected,quantity,stockOk:!stockInsufficient,balanceOk:!invalidBalance,outputsFilled});
  const estimate=estimatedYield(quantity,balance?.usefulQuantity);
  const canCalculate=!(disabled||!selected||!quantity||Number(quantity)<=0||stockInsufficient||invalidBalance);
  const reference=selected&&!isLegacy(selected.definition)?definition(selected.definition).referenceQuantity:undefined;
  const proposalFor=(portions:number)=>{try{return quantity&&reference?proposePortions(quantity,reference,portions):undefined}catch{return undefined}};
  const templateView=balanceSegments(Number(form.referenceQuantity)||0,formBalance,form.outputs.map((o,i)=>nameOf(o.insumoId)??`Resultado ${i+1}`));
  const activeTemplates=templates.filter(t=>t.active&&!isLegacy(t.definition));

  const detailCard=detail&&<section className={cardClass+' space-y-3'} aria-labelledby="transformation-detail-title">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 id="transformation-detail-title" className="flex items-center gap-2 text-[15px] font-bold text-ink-body"><Icon name="task_alt" className="text-[20px] text-ink-success"/><span className="min-w-0 break-words">Detalle confirmado · {detail.templateName}</span></h3>
        {detail.createdAt&&<p className="mt-0.5 text-[12px] text-ink-muted-3">{limaTime(detail.createdAt)}</p>}
      </div>
      <button className={btnSecondary+small} onClick={()=>setDetail(null)}><Icon name="close"/>Cerrar detalle</button>
    </div>
    <Summary value={detail}/>
    <p className="break-all text-[11px] text-ink-muted-3">{detail.createdAt&&limaTime(detail.createdAt)} · Usuario: {detail.actorUserId} · Terminal: {detail.deviceId}</p>
  </section>;

  return <section className="space-y-4 text-[13px] leading-5 text-ink-body" aria-label="Transformaciones de insumos">
    {/* Encabezado del panel: título, secciones y actualización en una sola franja */}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-[17px] font-black tracking-tight text-ink-brand"><Icon name="conversion_path" className="text-[22px]"/>Transformación y despiece</h2>
        <p className="text-[12px] text-ink-muted-3">Convierte un insumo en cortes o preparaciones. Cada ejecución conserva su rendimiento y costo.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className={segmentGroupClass} role="group" aria-label="Secciones de transformación">{([['execute','Ejecutar','conversion_path'],['templates','Fichas','description'],['history','Historial','history']] as const).map(([key,label,icon])=><button key={key} aria-pressed={mode===key} className={segmentClass(mode===key)} onClick={()=>{setMode(key);setDetail(null)}}><Icon name={icon} className="text-[17px]"/>{label}</button>)}</div>
        <button className={btnSecondary+small} disabled={busy||!online} onClick={()=>run(load)}><Icon name="refresh" className={`text-[18px] ${loading?'animate-spin':''}`}/>Actualizar</button>
      </div>
    </div>

    {!online&&<Notice tone="warning" icon="cloud_off">Sin conexión. Las transformaciones requieren confirmación del servidor; no se envían a la cola offline.</Notice>}
    {(error||loadError)&&<Notice tone="danger">{error||loadError}</Notice>}
    {refreshFailed&&<Notice tone="warning" role="alert" action={<button className={btnSecondary+small} disabled={busy||!online} onClick={()=>run(reloadConfirmedInventory)}><Icon name="refresh"/>Reintentar actualización</button>}>La transformación está confirmada, pero falta actualizar las existencias y costos en pantalla. No vuelvas a ejecutarla.</Notice>}
    {notice&&<Notice tone="success">{notice}</Notice>}
    {!loaded&&loading&&<p role="status" className="flex items-center gap-2 text-ink-muted-2"><Icon name="progress_activity" className="animate-spin text-[18px]"/>Cargando fichas e insumos…</p>}
    {!loaded&&!loading&&<EmptyState icon={online?'cloud_sync':'cloud_off'} title={online?"No se pudieron cargar los datos. Usa Actualizar para reintentar.":"Conéctate para consultar las fichas e insumos."}/>}
    {pending&&<Notice tone="warning" role="none" icon="hourglass_top">
      <h3 className="font-bold">Confirmación pendiente</h3>
      <p className="break-all">Solicitud {pending.id}. Consulta el resultado antes de realizar otra transformación.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={btnPrimary+small} disabled={busy||!online} onClick={()=>run(recover)}><Icon name="fact_check"/>Consultar resultado</button>
        {confirmedAbsent&&<><button className={btnSecondary+small} disabled={busy||!online||!manage} onClick={()=>run(()=>send(pending))}>Reenviar misma solicitud</button><button className={btnSecondary+small} disabled={busy||!online} onClick={()=>run(retryPending)}>Reintentar y revisar si fue rechazada</button></>}
      </div>
    </Notice>}

    {/* ───────── Fichas ───────── */}
    {loaded&&mode==='templates'&&<div className="grid items-start gap-4 lg:grid-cols-[minmax(240px,1fr)_2fr]">
      <div className={cardClass+' space-y-3'}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-[14px] font-bold"><Icon name="description" className="text-[18px] text-ink-brand"/>Fichas reutilizables</h3>
          <button className={btnPrimary+small} disabled={disabled} onClick={()=>setForm(blank())}><Icon name="add"/>Nueva ficha</button>
        </div>
        {!templates.length&&<EmptyState icon="note_add" title="Crea la primera ficha de transformación.">Define el insumo base, el lote de referencia y los resultados en porciones.</EmptyState>}
        <div className="grid gap-2">
          {templates.map(t=>{const current=form.id===t.id;return <button key={t.id} aria-pressed={current} onClick={()=>edit(t)}
            className={`w-full min-w-0 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edge-brand ${current?'border-edge-brand bg-surface-brand-solid-6 ring-1 ring-edge-brand':'border-edge-outline-3 bg-panel-9 hover:bg-panel-3'}`}>
            <span className="block break-words text-[14px] font-bold text-ink-body">{t.name}</span>
            <span className="mt-1 block text-[12px] text-ink-muted-3">{nameOf(t.sourceId)??"Insumo no disponible"} · {parseDefinition(t.definition).length} resultados</span>
            <span className="mt-2 flex flex-wrap gap-1.5">
              <Pill tone={t.active?'success':'neutral'}>{t.active?'Activa':'Inactiva'}</Pill>
              <Pill tone="neutral">Versión {t.version}</Pill>
              {isLegacy(t.definition)&&<Pill tone="warning" icon="warning">Requiere conversión</Pill>}
            </span>
          </button>})}
        </div>
      </div>
      <form className={cardClass+' space-y-5'} onSubmit={e=>{e.preventDefault();run(async()=>{const saved=await apiClient.post<Template>(base+'/templates'+scope,{...form,definitionVersion:3,outputs:form.outputs});edit(saved);await load();setNotice('Ficha guardada. Las ejecuciones anteriores no cambian.')})}}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-[15px] font-bold"><Icon name={form.expectedVersion?'edit_note':'note_add'} className="text-[20px] text-ink-brand"/>{form.expectedVersion?'Editar ficha':'Nueva ficha'}</h3>
          {form.expectedVersion>0&&<button type="button" className={btnQuiet+small+' !text-ink-danger-2'} disabled={disabled} onClick={()=>setDeleting(templates.find(t=>t.id===form.id)??null)}><Icon name="delete"/>Eliminar ficha</button>}
        </div>
        {templates.find(t=>t.id===form.id&&isLegacy(t.definition))&&<Notice tone="warning" role="none">Esta ficha requiere conversión a porciones. Define el lote de referencia y selecciona resultados con unidad Porción. Los insumos y registros anteriores se conservan.</Notice>}
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="mb-2 text-[12px] font-bold uppercase tracking-wide text-ink-muted-3">Datos de la ficha</legend>
          <label className={labelClass+' sm:col-span-2'}>Nombre<input required maxLength={150} className={field} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label>
          <label className={labelClass}>Insumo base<select required className={field} value={form.sourceId} onChange={e=>setForm({...form,sourceId:e.target.value,outputs:form.outputs.map(o=>({...o,equivalentUnit:unitsFor(ingredients.find(i=>i.id===e.target.value)?.unit??'kg')[1]}))})}>{choices()}</select></label>
          <label className={labelClass}>Consumo de referencia ({formSource?.unit??'unidad base'})<NumericInput required className={field} min="0.0001" step="0.0001" value={form.referenceQuantity} onChange={e=>setForm({...form,referenceQuantity:Number(e.target.value)})}/></label>
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="mb-1 text-[12px] font-bold uppercase tracking-wide text-ink-muted-3">Resultados por lote de referencia</legend>
          <p className="flex items-start gap-1.5 text-[12px] text-ink-muted-3"><Icon name="info" className="mt-px text-[15px]"/><span>Crea los resultados desde «Nuevo Insumo» con unidad Porción. Cada equivalencia representa el peso o volumen de una porción.</span></p>
          {form.outputs.map((o,index)=><div className="space-y-2 rounded-xl border border-edge-outline-3 bg-panel-3 p-3" key={index}>
            <div className="flex flex-wrap items-end gap-2">
              <label className={labelClass+' min-w-0 flex-1 basis-56'}>Resultado {index+1}<select aria-label={`Resultado ${index+1}`} required className={field} value={o.insumoId} onChange={e=>setForm({...form,outputs:form.outputs.map((r,n)=>n===index?{...r,insumoId:e.target.value}:r)})}>{choices([form.sourceId,...form.outputs.filter((_,n)=>n!==index).map(r=>r.insumoId)],true)}{o.insumoId&&ingredients.find(i=>i.id===o.insumoId)?.unit!=='Porción'&&<option value={o.insumoId} disabled>Selecciona un insumo en Porción</option>}</select></label>
              <button type="button" className={btnQuiet+small+' !text-ink-danger-2'} onClick={()=>setForm({...form,outputs:form.outputs.filter((_,n)=>n!==index)})} aria-label={`Quitar resultado ${index+1}`}><Icon name="close"/>Quitar</button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <label className={labelClass}>Porciones<NumericInput required aria-label={`Porciones ${index+1}`} className={field} min="0" step="0.0001" value={o.portions} onChange={e=>setForm({...form,outputs:form.outputs.map((r,n)=>n===index?{...r,portions:Number(e.target.value)}:r)})}/></label>
              <label className={labelClass}>Equivalencia por porción<NumericInput required aria-label={`Equivalencia ${index+1}`} className={field} min="0.0001" step="0.0001" value={o.equivalentQuantity} onChange={e=>setForm({...form,outputs:form.outputs.map((r,n)=>n===index?{...r,equivalentQuantity:Number(e.target.value)}:r)})}/></label>
              <label className={labelClass+' col-span-2 sm:col-span-1'}>Unidad<select aria-label={`Unidad equivalente ${index+1}`} className={field} value={o.equivalentUnit} onChange={e=>setForm({...form,outputs:form.outputs.map((r,n)=>n===index?{...r,equivalentUnit:e.target.value}:r)})}>{unitsFor(formSource?.unit??'kg').map(u=><option key={u}>{u}</option>)}</select></label>
            </div>
            <p className="flex flex-wrap items-center gap-2 text-[12px] text-ink-muted-3"><span className="tabular-nums">{o.portions} porciones × {o.equivalentQuantity} {o.equivalentUnit}</span><Pill tone="gold">= {formBalance?.totals[index]??'—'} {formSource?.unit}</Pill></p>
          </div>)}
          <button type="button" className={btnSecondary+small+' w-full border-dashed'} disabled={disabled||form.outputs.length>=100} onClick={()=>setForm({...form,outputs:[...form.outputs,{insumoId:'',portions:0,equivalentQuantity:0,equivalentUnit:unitsFor(formSource?.unit??'kg')[1]}]})}><Icon name="add"/>Añadir resultado</button>
        </fieldset>
        <BalanceBar view={templateView} unit={formSource?.unit??''} label="Lote de referencia"/>
        <p className="text-[12px] text-ink-muted-3">Cantidad útil: {formBalance?.usefulQuantity??'—'} {formSource?.unit} · Merma prevista: {formBalance?.calculatedWaste??'—'} {formSource?.unit}</p>
        {formBalance&&formBalance.calculatedWaste<0&&<p role="alert" className="flex items-center gap-1.5 text-ink-danger-2"><Icon name="error" className="text-[16px]"/>Los resultados superan el consumo de referencia.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-edge-outline-2 pt-4">
          <label className="flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" className="h-4 w-4 accent-surface-brand-solid" checked={form.active} onChange={e=>setForm({...form,active:e.target.checked})}/>Ficha activa</label>
          <button className={btnPrimary} disabled={disabled||!formBalance||formBalance.usefulQuantity<=0||formBalance.calculatedWaste<0||form.outputs.some(o=>!o.insumoId||o.equivalentQuantity<=0||ingredients.find(i=>i.id===o.insumoId)?.unit!=='Porción')}><Icon name="save"/>Guardar ficha</button>
        </div>
      </form>
    </div>}

    {replacement&&<Dialog labelId="replace-title" title="Recalcular propuestas" icon="restart_alt" tone="warning" alert onClose={()=>setReplacement(null)}
      footer={<><button className={btnSecondary} onClick={()=>setReplacement(null)}>Conservar ajustes</button><button className={btnPrimary} onClick={()=>replaceProposal(replacement.id,replacement.quantity)}>Recalcular propuestas</button></>}>
      Se reemplazarán las porciones, equivalencias y merma que ajustaste por las propuestas de la ficha.
    </Dialog>}
    {deleting&&<Dialog labelId="delete-template-title" title="Eliminar ficha" icon="delete" tone="danger" alert closeDisabled={busy} onClose={()=>setDeleting(null)}
      footer={<><button className={btnSecondary} onClick={()=>setDeleting(null)}>Cancelar</button><button className={btnDanger} disabled={busy||!online||!manage} onClick={()=>run(()=>removeTemplate(deleting))}><Icon name="delete"/>Eliminar ficha</button></>}>
      ¿Eliminar «{deleting.name}»? Su historial y movimientos se conservarán.
    </Dialog>}

    {/* ───────── Ejecutar ───────── */}
    {loaded&&mode==='execute'&&<div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)]">
      <div className={cardClass+' space-y-5'}>
        <Step n={1} icon="input" title="Insumo consumido">
          <label className={labelClass}>Ficha<select aria-label="Ficha" className={field} disabled={disabled} value={templateId} onChange={e=>changeProposal(e.target.value,quantity)}><option value="">Seleccionar ficha</option>{activeTemplates.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          {!activeTemplates.length&&<p className="flex items-center gap-1.5 text-ink-muted-2"><Icon name="info" className="text-[16px]"/>Primero crea una ficha en la sección Fichas.</p>}
          {source&&<div className="space-y-3 rounded-xl border border-edge-outline-3 bg-panel-3 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="min-w-0 break-words text-[14px]">{source.name}</strong>
              <span className="flex flex-wrap gap-1.5"><Pill tone="neutral" icon="inventory_2">Disponible: {Number(source.currentStock)} {source.unit}</Pill><Pill tone="gold" icon="sell">{money(Number(source.costPerUnit))}/{source.unit}</Pill></span>
            </div>
            <label className={labelClass}>Cantidad consumida ({source.unit})
              <span className="relative mt-1.5 block">
                <NumericInput key={inputRevision} aria-label={`Cantidad consumida (${source.unit})`} className={inputClass+' inventory-field !pr-14 !text-[16px] font-bold'} disabled={disabled} type="number" min="0.0001" step="0.0001" placeholder="0.0000" value={quantity} onChange={e=>changeProposal(templateId,e.target.value)}/>
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] font-bold text-ink-muted-3">{source.unit}</span>
              </span>
            </label>
            {usage&&<div className="space-y-1">
              <Meter pct={usage.pct} fill={usage.insufficient?BAR_FILLS.danger:usage.pct>80?BAR_FILLS.warning:BAR_FILLS.brand} label={`Uso del stock disponible: ${usage.pct}%`}/>
              <p className="flex flex-wrap justify-between gap-x-3 text-[11px] text-ink-muted-3"><span>Usa el {usage.pct}% del disponible</span>{usage.remaining!==null&&<span className="tabular-nums">Quedarán {usage.remaining} {source.unit}</span>}</p>
            </div>}
          </div>}
          {stockInsufficient&&<p role="alert" className={`flex items-start gap-1.5 rounded-xl border px-3 py-2 bg-surface-danger-solid-3 border-edge-danger-6 text-ink-danger-2`}><Icon name="error" className="mt-px text-[16px]"/>Stock insuficiente. Revisa la cantidad consumida o actualiza las existencias.</p>}
        </Step>

        {outputs.length>0&&<div className="border-t border-edge-outline-2 pt-5"><Step n={2} icon="call_split" title="Resultados obtenidos" aside={edited?<Pill tone="warning" icon="tune">Ajustado manualmente</Pill>:undefined}>
          {outputs.map((o,index)=>{const i=ingredients.find(i=>i.id===o.insumoId);const actual=executionOutputs[index];const proposed=proposalFor(o.portions);
            const portionsAdjusted=proposed!==undefined&&String(actual.quantity).trim()!==''&&!same(actual.quantity,proposed);
            const eqAdjusted=String(actual.equivalentQuantity).trim()!==''&&(!same(actual.equivalentQuantity,o.equivalentQuantity)||actual.equivalentUnit!==o.equivalentUnit);
            const adjustedField=' !border-edge-warning-5 !bg-surface-warning-strong-9';
            return <div className="min-w-0 space-y-2 rounded-xl border border-edge-outline-3 bg-panel-9 p-3" key={o.insumoId}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="flex min-w-0 items-center gap-2 break-words text-[14px] font-semibold"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${executeView.segments.find(s=>s.key==='out-'+index)?.fill??'bg-panel-17'}`}/>{i?.name??'Insumo no disponible'}</h4>
                <Pill tone="gold">= {balance?.totals[index]??'—'} {source?.unit}</Pill>
              </div>
              <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_minmax(0,0.75fr)]">
                <label className={labelClass}>Porciones obtenidas<NumericInput aria-label={`${i?.name} · porciones obtenidas`} className={field+(portionsAdjusted?adjustedField:'')} disabled={disabled} min="0" step="0.0001" value={actual.quantity} onChange={e=>{setQuantities({...quantities,[o.insumoId]:e.target.value});setEdited(true);invalidate()}}/></label>
                <span aria-hidden="true" className="hidden pb-3 text-[16px] font-bold text-ink-muted-3 sm:block">×</span>
                <label className={labelClass}>Por cada porción<NumericInput aria-label={`${i?.name} · equivalencia por porción`} className={field+(eqAdjusted?adjustedField:'')} disabled={disabled} min="0.0001" step="0.0001" value={actual.equivalentQuantity} onChange={e=>{setEquivalents({...equivalents,[o.insumoId]:e.target.value});setEdited(true);invalidate()}}/></label>
                <label className={labelClass+' col-span-2 sm:col-span-1'}>Unidad<select aria-label={`${i?.name} · unidad equivalente`} className={field} disabled={disabled} value={actual.equivalentUnit} onChange={e=>{setEquivalentUnits({...equivalentUnits,[o.insumoId]:e.target.value});setEdited(true);invalidate()}}>{unitsFor(source?.unit??'kg').map(u=><option key={u}>{u}</option>)}</select></label>
              </div>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-muted-3">
                <span>Total equivalente: {balance?.totals[index]??'—'} {source?.unit} · Referencia: {o.equivalentQuantity} {o.equivalentUnit}/porción</span>
                {portionsAdjusted&&<Pill tone="warning">Propuesta: {proposed} porciones</Pill>}
              </p>
            </div>})}
        </Step></div>}

        {source&&<div className="border-t border-edge-outline-2 pt-5"><Step n={3} icon="delete_sweep" title="Merma y balance" aside={<Pill tone={waste?'warning':'neutral'}>{waste?'Merma editada':'Merma calculada'}</Pill>}>
          <BalanceBar view={executeView} unit={source.unit}/>
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)_auto]">
            <label className={labelClass}>Merma<NumericInput aria-label="Merma" disabled={disabled} className={field} min="0" step="0.0001" value={waste?.quantity??(balance?.calculatedWaste??'')} onChange={e=>{setWaste({quantity:e.target.value,unit:waste?.unit??source.unit});invalidate()}}/></label>
            <label className={labelClass}>Unidad de merma<select aria-label="Unidad de merma" disabled={disabled} className={field} value={waste?.unit??source.unit} onChange={e=>{const old=waste??{quantity:String(balance?.calculatedWaste??0),unit:source.unit};try{setWaste({quantity:String(equivalentTotal(1,old.quantity,old.unit,e.target.value)),unit:e.target.value})}catch{setWaste({quantity:'',unit:e.target.value})}invalidate()}}>{unitsFor(source.unit).map(u=><option key={u}>{u}</option>)}</select></label>
            {waste&&<button className={btnQuiet+small+' col-span-2 sm:col-span-1'} disabled={disabled} onClick={()=>{setWaste(null);invalidate()}}><Icon name="restart_alt"/>Restablecer merma calculada</button>}
          </div>
          <p className="text-[12px] text-ink-muted-3">Útil: {balance?.usefulQuantity??'—'} {source.unit} · Diferencia de balance: {balance?.difference??'—'} {source.unit}</p>
          {quantity&&invalidBalance&&<p role="alert" className="flex items-start gap-1.5 text-ink-danger-2"><Icon name="error" className="mt-px text-[16px]"/>Revisa las cantidades: el consumo debe coincidir con los resultados y la merma, con al menos un resultado útil.</p>}
        </Step></div>}
      </div>

      <div className={cardClass+' space-y-4 lg:sticky lg:top-0'}>
        <h3 className="flex items-center gap-2 text-[15px] font-bold"><Icon name={preview?'fact_check':'checklist'} className="text-[20px] text-ink-brand"/>Revisión antes de confirmar</h3>
        {preview?<>
          <Summary value={preview}/>
          <Notice tone="info" role="none" icon="gavel">La merma queda absorbida en el costo de los resultados. Confirmar modifica existencias y registra el kardex de forma definitiva.</Notice>
          <button className={btnPrimary+' w-full !min-h-12 !text-[14px]'} disabled={disabled||!request} onClick={()=>run(()=>send(request!))}><Icon name="check_circle"/>Confirmar transformación</button>
        </>:<>
          {balance&&Number(quantity)>0?<dl className="grid grid-cols-3 gap-2">
            <div className="min-w-0 rounded-xl border border-edge-outline-3 bg-panel-9 p-2.5"><dt className="text-[11px] font-semibold uppercase text-ink-muted-3">Útil</dt><dd className="mt-0.5 break-words text-[15px] font-black tabular-nums">{balance.usefulQuantity} {source?.unit}</dd></div>
            <div className="min-w-0 rounded-xl border border-edge-warning-3 bg-surface-warning-strong-4 p-2.5"><dt className="text-[11px] font-semibold uppercase text-ink-warning">Merma</dt><dd className="mt-0.5 break-words text-[15px] font-black tabular-nums text-ink-warning">{balance.wasteQuantity} {source?.unit}</dd></div>
            <div className="min-w-0 rounded-xl border border-edge-outline-3 bg-panel-9 p-2.5"><dt className="text-[11px] font-semibold uppercase text-ink-muted-3">Rend. est.</dt><dd className="mt-0.5">{estimate!==null?<YieldMeter pct={estimate} compact/>:'—'}</dd></div>
          </dl>:<p className="rounded-xl border border-dashed border-edge-outline-3 bg-panel-3 p-3 text-ink-muted-3">Completa las cantidades y calcula para revisar merma, rendimiento y costo promedio resultante.</p>}
          <ReadinessList items={checks}/>
          <button className={btnPrimary+' w-full !min-h-12 !text-[14px]'} disabled={!canCalculate} onClick={()=>run(calculate)}><Icon name="calculate"/>Calcular rendimiento y costo</button>
          <p className="text-center text-[11px] text-ink-muted-3">El cálculo no modifica existencias; podrás revisar antes de confirmar.</p>
        </>}
      </div>
    </div>}

    {/* ───────── Historial ───────── */}
    {loaded&&mode==='history'&&<div className={`grid items-start gap-4 ${detail?'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]':''}`}>
      <div className={cardClass+' space-y-3'}>
        <h3 className="flex items-center gap-2 text-[14px] font-bold"><Icon name="history" className="text-[18px] text-ink-brand"/>Ejecuciones confirmadas</h3>
        {!history.length&&<EmptyState icon="history" title="No hay ejecuciones en esta página."/>}
        <div className="grid gap-2">
          {history.map(h=>{const s=JSON.parse(h.snapshot) as Preview;const current=detail?.createdAt===s.createdAt;return <button key={h.id} onClick={()=>setDetail(s)} aria-pressed={current}
            className={`grid w-full min-w-0 gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-edge-brand sm:grid-cols-[minmax(0,1fr)_auto] ${current?'border-edge-brand bg-surface-brand-solid-6 ring-1 ring-edge-brand':'border-edge-outline-3 bg-panel-9 hover:bg-panel-3'}`}>
            <span className="min-w-0 break-words">
              <span className="block text-[14px] font-bold text-ink-body">{s.templateName}</span>
              <small className="flex items-center gap-1 text-[12px] text-ink-muted-3"><Icon name="schedule" className="text-[14px]"/>{limaTime(h.createdAt)}</small>
              <span className="mt-1 block text-[12px] text-ink-muted-2 tabular-nums">{s.source.quantity} {s.source.unit} consumidos</span>
            </span>
            <span className="flex flex-wrap items-center gap-2 tabular-nums sm:flex-col sm:items-end sm:justify-center">
              <Pill tone={yieldTone(s.yieldPct)}>Rendimiento {s.yieldPct}%</Pill>
              <strong className="whitespace-nowrap text-[15px] text-ink-gold">{money(s.totalCost)}</strong>
            </span>
          </button>})}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-edge-outline-2 pt-3">
          <button className={btnSecondary+small} disabled={skip===0||busy} onClick={()=>setSkip(Math.max(0,skip-50))}><Icon name="chevron_left"/>Anterior</button>
          <span className="px-1 text-[12px] font-semibold text-ink-muted-3">Página {Math.floor(skip/50)+1}</span>
          <button className={btnSecondary+small} disabled={history.length<50||busy} onClick={()=>setSkip(skip+50)}>Siguiente<Icon name="chevron_right"/></button>
        </div>
      </div>
      {detailCard}
    </div>}
    {mode!=='history'&&detailCard}
  </section>;
}
