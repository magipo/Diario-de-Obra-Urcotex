'use strict';
/* Control de costes: los datos económicos nunca se consultan para encargados.
   OCR y coincidencias locales; no se utiliza un proveedor externo de IA. */
let costCatalog=[], costPrivate=[], costNotes=[], costLoadedProject='', costAvailable=false;
const costId=()=>crypto.randomUUID();
const euro=n=>new Intl.NumberFormat('es-ES',{style:'currency',currency:'EUR'}).format(n);
const costNum=v=>{const n=Number(String(v??'').trim().replace(',','.'));if(!Number.isFinite(n))throw new Error('Valor numérico incorrecto');return n;};
const costLabel=id=>costCatalog.find(c=>c.id===id)?.label || id || 'Sin asignar';
const costData=()=>JSON.parse(localStorage.getItem('urcotex-costs-v1')||'{"catalog":[],"private":[],"notes":[]}');
function costOptions(kind,id='',empty='Selecciona…') {return `<option value="">${empty}</option>`+costCatalog.filter(c=>c.kind===kind&&(c.active!==false||c.id===id)).map(c=>`<option value="${c.id}" ${id===c.id?'selected':''}>${esc(c.label)}${c.data.description?' · '+esc(c.data.description):''}${c.active===false?' (inactivo)':''}</option>`).join('');}
async function costFetch(table,order){
 const all=[];for(let offset=0;offset<100000;offset+=500){const {data,error}=await supabase.from(table).select('*').eq('project_id',currentProjectId).order(order).order('id').range(offset,offset+499);if(error)return {error};all.push(...data);if(data.length<500)return {data:all};}
 return {error:new Error('Demasiados registros para el informe local; reduce el archivo histórico o utiliza un informe de servidor.')};
}
async function loadCosts(force=false) {
 if(!currentProjectId)return false;
 if(!force&&costLoadedProject===currentProjectId&&costAvailable)return true;
 costCatalog=[];costPrivate=[];costNotes=[];costAvailable=false;
 const identity=profile?.id, requestedProject=currentProjectId;
 try {
  if(CLOUD){
   const results=await Promise.all([costFetch('cost_catalog','label'),costFetch('delivery_notes','work_date'),isAdmin()?costFetch('cost_private','updated_at'):Promise.resolve({data:[]})]);
   for(const r of results)if(r.error)throw r.error;
   if(identity!==profile?.id||requestedProject!==currentProjectId)return false;
   [costCatalog,costNotes,costPrivate]=results.map(r=>r.data||[]);
  }else{const db=costData();costCatalog=db.catalog.filter(c=>c.project_id===currentProjectId);costNotes=db.notes.filter(c=>c.project_id===currentProjectId);costPrivate=isAdmin()?db.private.filter(c=>c.project_id===currentProjectId):[];}
  costLoadedProject=currentProjectId;costAvailable=true;return true;
 }catch(e){costLoadedProject='';console.warn('Control de costes no disponible:',e.message);return false;}
}
async function costSave(table,row){
 if(table!=='delivery_notes'&&!isAdmin())throw new Error('Solo el jefe puede modificar catálogos o costes');
 const data={...row,id:row.id||costId(),project_id:currentProjectId};
 if(CLOUD){const{error}=await supabase.from(table).upsert(data);if(error)throw error;}
 else {const db=costData();const key={cost_catalog:'catalog',cost_private:'private',delivery_notes:'notes'}[table];const i=db[key].findIndex(r=>r.id===data.id);if(i<0)db[key].push(data);else db[key][i]=data;localStorage.setItem('urcotex-costs-v1',JSON.stringify(db));}
 await loadCosts(true);return data;
}
async function costGuard(fn){try{await fn();}catch(e){toast(e.message||'No se pudo completar la operación',true);}}
function companyMode(id){return costCatalog.find(c=>c.kind==='company_mode'&&c.data.company_id===id)?.data.mode||'unconfigured';}
function costTeamTemplate(team){
 if(!costAvailable)return '';
 const defaultMode=companyMode($('#entryCompany')?.value||'');
 const mode=team.mode||defaultMode;
 const rows=team.labor||[];
 return `<div class="cost-team"><div class="field"><label>Código de imputación<select class="team-code">${costOptions('code',team.code_id,'Sin imputar (pendiente)')}</select></label></div>
 <div class="field"><label>Modalidad del equipo<select class="team-mode"><option value="unconfigured" ${mode==='unconfigured'?'selected':''}>Sin configurar</option><option value="closed" ${mode==='closed'?'selected':''}>Precio cerrado</option><option value="hours" ${mode==='hours'?'selected':''}>Por horas / administración</option></select></label><small>Habitual del industrial: ${defaultMode==='hours'?'por horas':defaultMode==='closed'?'precio cerrado':'pendiente del jefe'}. Las excepciones quedan registradas en el equipo.</small></div>
 <div class="field"><label>Motivo de la excepción (si cambia la modalidad habitual)<input class="team-exception" maxlength="300" value="${esc(team.exception||'')}"></label></div>
 <div class="labor-rows">${rows.map(costLaborRow).join('')}</div><button type="button" class="add-team-btn add-labor">+ Añadir categoría de trabajadores</button><small class="optional">Cada fila indica personas de una categoría. En modalidad por horas, horas por persona. Usa otra fila si tienen jornadas distintas. Los precios cerrados no requieren horas.</small></div>`;
}
function costLaborRow(r={}){return `<div class="labor-row"><label>Categoría<select class="labor-category">${costOptions('category',r.category_id)}</select></label><div class="two-col"><label>Personas<input class="labor-count" type="number" min="0" max="999" step="1" value="${Number(r.count||1)}"></label><label>Horas/persona<input class="labor-hours" type="number" min="0" max="24" step="0.25" value="${Number(r.hours||0)}"></label></div><button type="button" class="remove-labor">Quitar categoría</button></div>`;}
function readCostTeam(card){
 const editor=card.querySelector('.cost-team');if(!editor)return {};
 const labor=[...card.querySelectorAll('.labor-row')].map(r=>({category_id:r.querySelector('.labor-category').value,count:Number(r.querySelector('.labor-count').value),hours:Number(r.querySelector('.labor-hours').value)}));
 return {code_id:card.querySelector('.team-code').value,mode:card.querySelector('.team-mode').value,exception:card.querySelector('.team-exception').value.trim(),labor};
}
function validateCostTeams(teams){
 if(!costAvailable)return;
 const def=companyMode($('#entryCompany').value);
 for(const t of teams){
  if(['hours','closed'].includes(t.mode)&&!t.code_id)throw new Error(`${t.name}: selecciona un código de imputación`);
  if(t.mode==='hours'&&!t.labor.length)throw new Error(`${t.name}: el trabajo por horas necesita código y categorías`);
  if(def!=='unconfigured'&&t.mode!==def&&!t.exception)throw new Error(`${t.name}: explica el motivo de la excepción`);
  for(const l of t.labor||[]){if(!l.category_id||!Number.isInteger(l.count)||l.count<0||l.count>999)throw new Error(`${t.name}: revisa categorías y personas`);if(t.mode==='hours'&&(!Number.isFinite(l.hours)||l.hours<=0||l.hours>24))throw new Error(`${t.name}: indica horas entre 0 y 24`);}
 }
}
document.addEventListener('click',e=>{
 const add=e.target.closest('.add-labor');if(add){const card=add.closest('.team-card');card.querySelector('.labor-rows').insertAdjacentHTML('beforeend',costLaborRow());syncLaborCount(card);}
 const rem=e.target.closest('.remove-labor');if(rem){const card=rem.closest('.team-card');rem.closest('.labor-row').remove();syncLaborCount(card);}
});
function syncLaborCount(card){const rows=[...card.querySelectorAll('.labor-row')];const input=card.querySelector('.team-workers');input.readOnly=rows.length>0;if(rows.length)input.value=rows.reduce((n,r)=>n+Number(r.querySelector('.labor-count').value||0),0);updateTeamTotals();}
document.addEventListener('input',e=>{if(e.target.matches('.labor-count'))syncLaborCount(e.target.closest('.team-card'));});

async function renderCosts(){
 const host=$('#view-costs');host.innerHTML='<p>Cargando control de obra…</p>';
 if(!currentProjectId){host.innerHTML='<p>Selecciona una obra.</p>';return;}
 if(!await loadCosts(true)){host.innerHTML='<div class="empty"><h3>Actualización de base de datos pendiente</h3><p>El jefe debe ejecutar ACTUALIZACION_CONTROL_COSTES.sql después de la actualización de documentos. El diario existente sigue disponible.</p></div>';return;}
 host.innerHTML=`<div class="section-head"><div><h2>Albaranes e imputación</h2><small>${esc(project()?.name)}</small></div><button class="primary-btn" id="newNote" style="width:auto">+ Albarán</button></div>
 <p class="optional">OCR y sugerencias por reglas en este dispositivo. Revisa siempre la lectura. No se envían documentos a servicios externos de IA.</p>
 <div class="cost-actions"><button id="exportNotes">Excel albaranes</button>${isAdmin()?'<button id="costCatalogButton">Códigos y categorías</button><button id="costFinanceButton">Tarifas y presupuesto</button><button id="costReportButton">Informe económico</button>':''}</div>
 <div class="history-tools"><input type="date" id="costFrom" value="${todayISO().slice(0,7)}-01"><input type="date" id="costTo" value="${todayISO()}"></div>
 <div id="costNoteList">${costNotes.map(n=>`<button class="cost-note" data-note-id="${n.id}"><strong>${esc(companies.find(c=>c.id===n.company_id)?.name||'Industrial')} · ${esc(n.number)}</strong><span>${esc(n.work_date)} · ${n.lines.length} líneas · ${n.lines.filter(l=>!l.code_id).length} pendientes de imputar</span></button>`).join('')||'<div class="empty">Todavía no hay albaranes registrados.</div>'}</div>`;
 $('#newNote').onclick=()=>openCostNote();
 host.querySelectorAll('[data-note-id]').forEach(b=>b.onclick=()=>openCostNote(costNotes.find(n=>n.id===b.dataset.noteId)));
 $('#exportNotes').onclick=()=>costGuard(()=>exportCostNotes());
 if(isAdmin()){$('#costCatalogButton').onclick=openCostCatalog;$('#costFinanceButton').onclick=()=>openCostFinance();$('#costReportButton').onclick=()=>costGuard(()=>openCostReport());}
}
function openCostCatalog(){
 if(!isAdmin())return;
 openModal(`${sheetHeader('Catálogos de esta obra','Solo el jefe puede modificarlos')}<div class="form"><p>Desactiva los códigos históricos en vez de borrarlos. Los presupuestos se gestionan en un apartado privado.</p>
 <button class="primary-btn" id="newCatalog">+ Código, partida, categoría o modalidad</button><button type="button" id="catalogTemplate">Plantilla Excel</button><label>Importar Excel<input id="catalogImport" type="file" accept=".xlsx"></label><div id="importPreview"></div>
 ${costCatalog.map(c=>`<button class="cost-note" data-catalog="${c.id}">${esc(c.kind)} · ${esc(c.label)} ${c.active===false?'(inactivo)':''}</button>`).join('')}</div>`);
 $('#newCatalog').onclick=()=>openCatalogForm();$$('[data-catalog]').forEach(b=>b.onclick=()=>openCatalogForm(costCatalog.find(c=>c.id===b.dataset.catalog)));
 $('#catalogTemplate').onclick=()=>costBook('Plantilla_catalogos',[{name:'Catalogos',rows:[{Tipo:'code',Nombre:'01 · Estructura',Codigo_padre:'',Industrial:'',Modalidad:'',Palabras_clave:'hormigón,acero'},{Tipo:'item',Nombre:'01.01 Hormigón',Codigo_padre:'01 · Estructura',Industrial:'',Modalidad:'',Palabras_clave:'hormigón'},{Tipo:'category',Nombre:'Oficial',Codigo_padre:'',Industrial:'',Modalidad:'',Palabras_clave:''}]}]);
 $('#catalogImport').onchange=e=>costGuard(()=>previewCatalogImport(e.target.files[0]));
}
function openCatalogForm(c={}){
 const d=c.data||{};
 openModal(`${sheetHeader('Ficha de catálogo')}<form class="form" id="catalogForm"><label>Tipo<select id="catKind" ${c.id?'disabled':''}>${['code','item','category','company_mode'].map(k=>`<option value="${k}" ${c.kind===k?'selected':''}>${({code:'Código de imputación',item:'Partida de presupuesto',category:'Categoría profesional',company_mode:'Modalidad de industrial'})[k]}</option>`).join('')}</select></label><label>Nombre / código único<input id="catLabel" required maxlength="200" value="${esc(c.label)}"></label><label>Descripción<input id="catDescription" value="${esc(d.description)}"></label><label>Código padre (solo partidas)<select id="catParent">${costOptions('code',d.code_id)}</select></label><label>Industrial (solo modalidad)<select id="catCompany"><option value=""></option>${companies.filter(x=>x.project_id===currentProjectId).map(x=>`<option value="${x.id}" ${d.company_id===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label><label>Modalidad habitual<select id="catMode"><option value="closed" ${d.mode==='closed'?'selected':''}>Precio cerrado</option><option value="hours" ${d.mode==='hours'?'selected':''}>Por horas</option></select></label><label>Palabras clave separadas por coma<input id="catKeywords" value="${esc(d.keywords||'')}"></label><label><input type="checkbox" id="catActive" ${c.active!==false?'checked':''}> Activo</label><button class="primary-btn">Guardar</button></form>`);
 $('#catalogForm').onsubmit=e=>{e.preventDefault();costGuard(async()=>{
  const kind=$('#catKind').value;const data={keywords:$('#catKeywords').value,description:$('#catDescription').value};
  if(kind==='item'){if(!$('#catParent').value)throw new Error('Selecciona el código padre');data.code_id=$('#catParent').value;}
  if(kind==='company_mode'){if(!$('#catCompany').value)throw new Error('Selecciona un industrial');data.company_id=$('#catCompany').value;data.mode=$('#catMode').value;if(costCatalog.some(x=>x.kind===kind&&x.id!==c.id&&x.data.company_id===data.company_id))throw new Error('Edita la modalidad existente de ese industrial');}
  await costSave('cost_catalog',{id:c.id,kind,label:$('#catLabel').value.trim(),active:$('#catActive').checked,data});closeModal();await renderCosts();toast('Catálogo guardado');
 });};
}
async function previewCatalogImport(file){
 if(!file)return;
 const wb=XLSX.read(await file.arrayBuffer(),{type:'array'});const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:''});
 if(!rows.length||rows.length>1000)throw new Error('Importa entre 1 y 1000 filas');
 const prepared=[];const known=new Map(costCatalog.map(c=>[c.kind+'|'+c.label.toLowerCase(),c]));
 for(const row of rows){const kind=String(row.Tipo).trim(),label=String(row.Nombre).trim();if(!['code','item','category','company_mode'].includes(kind)||!label)throw new Error('Tipo o Nombre incorrecto');const key=kind+'|'+label.toLowerCase();if(known.has(key))throw new Error('Ya existe o está duplicado: '+label);const x={id:costId(),kind,label,active:true,data:{keywords:String(row.Palabras_clave||''),description:String(row.Descripcion||'')}};known.set(key,x);prepared.push({x,row});}
 for(const {x,row} of prepared){if(x.kind==='item'){const parent=known.get('code|'+String(row.Codigo_padre).trim().toLowerCase());if(!parent)throw new Error('Código padre desconocido: '+row.Codigo_padre);x.data.code_id=parent.id;}
 if(x.kind==='company_mode'){const comp=companies.find(c=>c.project_id===currentProjectId&&c.name===String(row.Industrial).trim());if(!comp||!['hours','closed'].includes(String(row.Modalidad)))throw new Error('Industrial o modalidad inválidos');x.data.company_id=comp.id;x.data.mode=String(row.Modalidad);}}
 $('#importPreview').innerHTML=`<p>${prepared.length} filas nuevas válidas. No se sobrescribirán registros.</p><button type="button" id="confirmCatalogImport">Confirmar importación</button>`;
 $('#confirmCatalogImport').onclick=()=>costGuard(async()=>{let count=0;try{for(const {x}of prepared.sort((a,b)=>(a.x.kind==='code'?-1:1)-(b.x.kind==='code'?-1:1))){await costSave('cost_catalog',x);count++;}}catch(e){throw new Error(`Importadas ${count} filas. Revisa antes de repetir: ${e.message}`);}closeModal();await renderCosts();toast('Catálogo importado');});
}
function openCostFinance(kind='rate'){
 if(!isAdmin())return;
 openModal(`${sheetHeader('Datos económicos privados','Solo el jefe · importes netos sin IVA')}<div class="form"><div class="cost-actions"><button id="addRate">+ Tarifa</button><button id="addBudget">+ Presupuesto de partida</button><button id="addCert">+ Certificación ejecutada</button></div><button id="ratesTemplate">Plantilla tarifas</button><label>Importar tarifas Excel<input id="ratesImport" type="file" accept=".xlsx"></label><div id="ratePreview"></div>${costPrivate.filter(c=>c.kind!=='valuation').map(c=>`<button class="cost-note" data-private="${c.id}">${esc(c.kind)} · ${esc(c.label)}</button>`).join('')}</div>`);
 $('#addRate').onclick=()=>openPrivateForm('rate');$('#addBudget').onclick=()=>openPrivateForm('budget');$('#addCert').onclick=()=>openPrivateForm('certificate');$$('[data-private]').forEach(b=>b.onclick=()=>{const r=costPrivate.find(x=>x.id===b.dataset.private);openPrivateForm(r.kind,r);});
 $('#ratesTemplate').onclick=()=>costBook('Plantilla_tarifas',[{name:'Tarifas',rows:[{Industrial:companies.find(c=>c.project_id===currentProjectId)?.name||'Industrial',Categoria:costCatalog.find(c=>c.kind==='category')?.label||'Oficial',Desde:todayISO(),Euros_hora:25}]}]);
 $('#ratesImport').onchange=e=>costGuard(()=>previewRates(e.target.files[0]));
}
async function previewRates(file){
 const wb=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false});const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{defval:''});if(!rows.length||rows.length>1000)throw new Error('De 1 a 1000 tarifas');const seen=new Set();
 const prepared=rows.map(r=>{const company=companies.find(c=>c.project_id===currentProjectId&&c.name===String(r.Industrial).trim());const category=costCatalog.find(c=>c.kind==='category'&&c.label===String(r.Categoria).trim());const start=String(r.Desde),price=costNum(r.Euros_hora);if(!company||!category||!/^\d{4}-\d{2}-\d{2}$/.test(start)||price<0)throw new Error('Revisa industrial, categoría, fecha ISO AAAA-MM-DD y precio');const key=company.id+category.id+start;if(seen.has(key)||costPrivate.some(x=>x.kind==='rate'&&x.data.company_id===company.id&&x.data.category_id===category.id&&x.data.start===start))throw new Error('Tarifa duplicada');seen.add(key);return {kind:'rate',label:`${company.name} · ${category.label} · ${start}`,data:{company_id:company.id,category_id:category.id,start,price}};});
 $('#ratePreview').innerHTML=`<p>${prepared.length} tarifas nuevas. No modifican valoraciones históricas.</p><button id="confirmRates">Confirmar importación</button>`;
 $('#confirmRates').onclick=()=>costGuard(async()=>{let count=0;try{for(const r of prepared){await costSave('cost_private',r);count++;}}catch(e){throw new Error(`Se han importado ${count}. ${e.message}`);}closeModal();await renderCosts();toast('Tarifas importadas');});
}
function openPrivateForm(kind,r={}){
 if(!isAdmin())return;const d=r.data||{};
 openModal(`${sheetHeader(kind==='rate'?'Tarifa por hora':kind==='budget'?'Presupuesto de partida':'Certificación ejecutada','Privado del jefe')}<form class="form" id="privateForm">
 <label>Referencia / descripción<input id="privLabel" required value="${esc(r.label)}"></label>
 ${kind!=='budget'?`<label>Industrial<select id="privCompany" required><option value=""></option>${companies.filter(c=>c.project_id===currentProjectId).map(c=>`<option value="${c.id}" ${d.company_id===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>`:''}
 ${kind==='rate'?`<label>Categoría<select id="privCategory" required>${costOptions('category',d.category_id)}</select></label><label>Vigente desde<input id="privDate" type="date" required value="${esc(d.start||todayISO())}"></label><label>Euros/hora<input id="privPrice" type="number" min="0" step="0.01" required value="${d.price??''}"></label><p>La siguiente fecha de tarifa cierra esta vigencia. Editar una tarifa no cambia costes ya aprobados. Para corregirlos, revalora expresamente el parte.</p>`:
 `<label>${kind==='budget'?'Partida':'Código'}<select id="privCode" required>${costOptions(kind==='budget'?'item':'code',kind==='budget'?d.item_id:d.code_id)}</select></label><label>Tipo de coste<select id="privType"><option value="material" ${d.type==='material'?'selected':''}>Material</option><option value="labor" ${d.type==='labor'?'selected':''}>Mano de obra</option><option value="other" ${d.type==='other'?'selected':''}>Otros costes</option></select></label>${kind==='budget'?`<label>Unidad<input id="privUnit" value="${esc(d.unit)}"></label><label>Cantidad presupuestada<input id="privQty" type="number" min="0" step="0.001" required value="${d.quantity??''}"></label><label>Precio unitario neto<input id="privPrice" type="number" min="0" step="0.01" required value="${d.price??''}"></label>`:`<label>Fecha de ejecución<input id="privDate" type="date" value="${esc(d.date||todayISO())}" required></label><label>Importe ejecutado de ESTE periodo (no acumulado)<input id="privAmount" type="number" step="0.01" required value="${d.amount??''}"></label><label><input id="privApproved" type="checkbox" ${d.approved?'checked':''}> Aprobada para contabilizar</label><p>No vuelvas a introducir un importe ya recogido en un albarán de materiales o en otro certificado. Un pago o anticipo no equivale a trabajo ejecutado.</p>`}`}
 <button class="primary-btn">Guardar dato privado</button></form>`);
 $('#privateForm').onsubmit=e=>{e.preventDefault();costGuard(async()=>{let data;
 if(kind==='rate'){data={company_id:$('#privCompany').value,category_id:$('#privCategory').value,start:$('#privDate').value,price:costNum($('#privPrice').value)};if(costPrivate.some(x=>x.kind==='rate'&&x.id!==r.id&&x.data.company_id===data.company_id&&x.data.category_id===data.category_id&&x.data.start===data.start))throw new Error('Ya existe esa tarifa; edita la existente');}
 else if(kind==='budget'){const item=costCatalog.find(c=>c.id===$('#privCode').value);data={item_id:item.id,code_id:item.data.code_id,type:$('#privType').value,unit:$('#privUnit').value,quantity:costNum($('#privQty').value),price:costNum($('#privPrice').value)};if(costPrivate.some(x=>x.kind==='budget'&&x.id!==r.id&&x.data.item_id===data.item_id&&x.data.type===data.type))throw new Error('Ya hay presupuesto para esa partida y tipo; edítalo');}
 else data={company_id:$('#privCompany').value,code_id:$('#privCode').value,type:$('#privType').value,date:$('#privDate').value,amount:costNum($('#privAmount').value),approved:$('#privApproved').checked};
 await costSave('cost_private',{id:r.id,kind,label:$('#privLabel').value.trim(),data});closeModal();await renderCosts();toast('Guardado');});};
}

function costLineTemplate(l={}){
 return `<div class="cost-line" data-line-id="${esc(l.id||costId())}"><label>Descripción<input class="line-description" required maxlength="1000" value="${esc(l.description)}"></label><div class="two-col"><label>Cantidad<input class="line-qty" type="number" min="0" step="0.001" value="${Number(l.quantity??1)}"></label><label>Unidad<input class="line-unit" value="${esc(l.unit||'ud')}"></label><label>Precio neto<input class="line-price" type="number" min="0" step="0.0001" value="${Number(l.price||0)}"></label><label>Descuento %<input class="line-discount" type="number" min="0" max="100" step="0.01" value="${Number(l.discount||0)}"></label></div><label>Movimiento<select class="line-direction"><option value="delivery" ${l.direction==='delivery'?'selected':''}>Entrega</option><option value="return" ${l.direction==='return'?'selected':''}>Devolución (resta)</option></select></label><label>Tipo<select class="line-type"><option value="material" ${l.type==='material'?'selected':''}>Material</option><option value="labor" ${l.type==='labor'?'selected':''}>Mano de obra documental (no sumar a horas)</option><option value="other" ${l.type==='other'?'selected':''}>Otros costes</option></select></label><label>Código manual<select class="line-code">${costOptions('code',l.code_id,'Sin asignar')}</select></label><label>Partida opcional<select class="line-item">${costOptions('item',l.item_id,'Solo código / sin partida')}</select></label><input type="hidden" class="line-origin" value="${esc(l.origin||'unassigned')}"><input type="hidden" class="line-proposal" value="${esc(l.suggested_code||'')}"><p class="line-suggestion">${l.suggested_code?'Propuesta pendiente: '+esc(costLabel(l.suggested_code)):l.origin==='approved'?'Propuesta aprobada por el jefe':''}</p>${isAdmin()?'<button class="approve-proposal" type="button">Aprobar propuesta</button>':''}<button class="suggest-line" type="button">Sugerir código</button><button class="remove-line" type="button">Quitar línea</button></div>`;
}
function readCostLines(){return $$('.cost-line').map(c=>({id:c.dataset.lineId,description:c.querySelector('.line-description').value.trim(),quantity:costNum(c.querySelector('.line-qty').value),unit:c.querySelector('.line-unit').value.trim(),price:costNum(c.querySelector('.line-price').value),discount:costNum(c.querySelector('.line-discount').value),direction:c.querySelector('.line-direction').value,type:c.querySelector('.line-type').value,code_id:c.querySelector('.line-code').value,item_id:c.querySelector('.line-item').value,origin:c.querySelector('.line-origin').value,suggested_code:c.querySelector('.line-proposal').value}));}
const costNormalize=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function suggestCostCode(description){
 const text=costNormalize(description);const scores=new Map();
 for(const c of costCatalog.filter(c=>['code','item'].includes(c.kind)&&c.active!==false)){
  const tokens=costNormalize(c.label+' '+(c.data.description||'')+' '+(c.data.keywords||'')).split(/[^a-z0-9]+/).filter(w=>w.length>3);
  const matches=[...new Set(tokens)].filter(w=>text.includes(w));if(!matches.length)continue;
  const id=c.kind==='code'?c.id:c.data.code_id;if(!costCatalog.some(x=>x.id===id&&x.kind==='code'&&x.active!==false))continue;
  const prev=scores.get(id)||{score:0,words:[]};prev.score+=matches.length;prev.words.push(...matches);scores.set(id,prev);
 }
 const ranked=[...scores].sort((a,b)=>b[1].score-a[1].score);if(!ranked.length)return null;
 if(ranked[1]?.[1].score===ranked[0][1].score)return {ambiguous:true};return {id:ranked[0][0],words:[...new Set(ranked[0][1].words)]};
}
function suggestLine(card){
 if(card.querySelector('.line-code').value)return;
 const suggestion=suggestCostCode(card.querySelector('.line-description').value);
 card.querySelector('.line-proposal').value=suggestion?.id||'';
 card.querySelector('.line-origin').value=suggestion?.id?'suggested':'unassigned';
 card.querySelector('.line-suggestion').textContent=suggestion?.id?`Propuesta pendiente del jefe: ${costLabel(suggestion.id)} · coincidencias: ${suggestion.words.join(', ')}`:suggestion?.ambiguous?'Coincidencias dudosas: asignación pendiente del jefe':'Sin coincidencia suficiente: pendiente';
}
let activeOCR=null,ocrCancelled=false;
document.addEventListener('click',e=>{if(e.target.closest('#modal [data-close]')){ocrCancelled=true;if(activeOCR){activeOCR.terminate().catch(()=>{});activeOCR=null;}}});
async function openCostNote(note={}){
 const attachments=structuredClone(note.attachments||[]);const rawFiles=new Map();let readingNote=false;
 openModal(`${sheetHeader(note.id?'Editar albarán':'Nuevo albarán','Verifica la lectura antes de guardar')}<form class="form" id="noteForm"><label>Industrial<select id="noteCompany" required><option value=""></option>${companies.filter(c=>c.project_id===currentProjectId).map(c=>`<option value="${c.id}" ${c.id===note.company_id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><div class="two-col"><label>Número albarán<input id="noteNumber" required maxlength="100" value="${esc(note.number)}"></label><label>Fecha<input type="date" id="noteDate" required value="${esc(note.work_date||todayISO())}"></label></div>
 <section class="docs-section"><h3>Lectura local de foto o PDF</h3><p>Máximo 10 MB y 5 páginas para OCR. Los resultados son propuestas y pueden contener errores. Al guardar, el original se almacena en Supabase privado, como los demás adjuntos.</p><input id="ocrFile" type="file" accept="image/jpeg,image/png,image/webp,application/pdf"><button type="button" id="runOCR">Leer documento</button><button type="button" id="cancelOCR">Cancelar lectura</button><p id="ocrProgress" role="status"></p><label>Texto reconocido (editable)<textarea id="ocrText" rows="5"></textarea></label><button type="button" id="parseOCR">Proponer líneas desde el texto</button><small>Para líneas tabuladas: descripción, cantidad y precio en columnas separadas por punto y coma o tabulaciones. La lectura de tablas libres es aproximada.</small><div id="noteAttachments">${documentButtons(attachments)}${attachments.map(a=>`<button type="button" data-note-remove-file="${a.id}">Quitar ${esc(a.name)}</button>`).join('')}</div></section>
 <div id="noteLines">${(note.lines||[]).map(costLineTemplate).join('')}</div><button type="button" id="addNoteLine">+ Añadir línea</button><button type="button" id="suggestAll">Proponer códigos vacíos</button>
 <label>Número factura (si existe)<input id="noteInvoice" value="${esc(note.invoice)}"></label><label>Fecha factura<input type="date" id="noteInvoiceDate" value="${esc(note.invoice_date||'')}"></label><label>Información adicional<textarea id="noteInfo">${esc(note.info)}</textarea></label><label><input type="checkbox" id="noteChecked" required> He revisado descripciones, cantidades, precios y fecha contra el original.</label><button class="primary-btn" id="saveNote">Guardar albarán</button></form>`);
 $('#addNoteLine').onclick=()=>$('#noteLines').insertAdjacentHTML('beforeend',costLineTemplate());
 $('#noteLines').onclick=e=>{const card=e.target.closest('.cost-line');if(!card)return;if(e.target.closest('.remove-line'))card.remove();if(e.target.closest('.suggest-line'))suggestLine(card);if(e.target.closest('.approve-proposal')&&isAdmin()){const id=card.querySelector('.line-proposal').value;if(!id)return toast('No hay propuesta');if(!costCatalog.some(c=>c.id===id&&c.active!==false))return toast('El código propuesto ya no está activo',true);card.querySelector('.line-code').value=id;card.querySelector('.line-origin').value='approved';card.querySelector('.line-suggestion').textContent='Aprobada por el jefe';}};
 $('#noteLines').addEventListener('input',e=>{const card=e.target.closest('.cost-line');if(card&&card.querySelector('.line-origin').value==='approved'&&!e.target.matches('.line-code,.line-item')){card.querySelector('.line-proposal').value=card.querySelector('.line-code').value;card.querySelector('.line-code').value='';card.querySelector('.line-origin').value='suggested';card.querySelector('.line-suggestion').textContent='Línea modificada: requiere nueva asignación o aprobación';}});
 $('#noteLines').onchange=e=>{if(e.target.matches('.line-code,.line-item')){const card=e.target.closest('.cost-line');card.querySelector('.line-origin').value=card.querySelector('.line-code').value?'manual':'unassigned';if(e.target.matches('.line-code'))card.querySelector('.line-item').value='';}};
 $('#suggestAll').onclick=()=>$$('.cost-line').forEach(suggestLine);
 $('#noteAttachments').onclick=e=>{const rem=e.target.closest('[data-note-remove-file]');if(rem){const i=attachments.findIndex(a=>a.id===rem.dataset.noteRemoveFile);if(i>=0){rawFiles.delete(attachments[i].id);attachments.splice(i,1);}rem.remove();const b=$('#noteAttachments [data-document="'+rem.dataset.noteRemoveFile+'"]');b?.remove();return;}const b=e.target.closest('[data-document]');if(b){const f=attachments.find(a=>a.id===b.dataset.document);if(f){const raw=rawFiles.get(f.id);if(raw){const url=URL.createObjectURL(raw);const a=document.createElement('a');a.href=url;a.download=f.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}else openDocument(f);}}};
 $('#cancelOCR').onclick=()=>{ocrCancelled=true;if(activeOCR){activeOCR.terminate();activeOCR=null;}$('#ocrProgress').textContent='Lectura cancelada';};
 $('#runOCR').onclick=()=>costGuard(async()=>{
  const file=$('#ocrFile').files[0];if(!file)throw new Error('Selecciona una foto o PDF');if(!FILE_TYPES.includes(file.type)||file.size>10*1024*1024)throw new Error('Solo JPG, PNG, WebP o PDF, máximo 10 MB');
  const bytes=await file.arrayBuffer();const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
  if(costNotes.some(n=>n.id!==note.id&&(n.attachments||[]).some(a=>a.hash===hash)))throw new Error('Este archivo ya está vinculado a otro albarán');
  $('#runOCR').disabled=true;$('#saveNote').disabled=true;readingNote=true;ocrCancelled=false;
  try{const text=await localOCR(file,bytes,p=>{if($('#ocrProgress'))$('#ocrProgress').textContent=p;});if(ocrCancelled)return;$('#ocrText').value=text;
   if(!attachments.some(a=>a.hash===hash)){if(attachments.length>=10)throw new Error('Máximo 10 originales por albarán');const meta={id:costId(),name:file.name,type:file.type,size:file.size,hash};if(!CLOUD){if(file.size>1024*1024)throw new Error('En demo el original debe ocupar menos de 1 MB');meta.data=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(file);});}else rawFiles.set(meta.id,file);attachments.push(meta);$('#noteAttachments').innerHTML=documentButtons(attachments)+attachments.map(a=>`<button type="button" data-note-remove-file="${a.id}">Quitar ${esc(a.name)}</button>`).join('');}
   $('#ocrProgress').textContent='Lectura terminada. Revisa el texto y propone las líneas.';
  }finally{readingNote=false;if($('#runOCR'))$('#runOCR').disabled=false;if($('#saveNote'))$('#saveNote').disabled=false;}
 });
 $('#parseOCR').onclick=()=>costGuard(async()=>{
  const text=$('#ocrText').value;const parsed=parseOCRText(text);if(!parsed.length)throw new Error('No se han reconocido líneas fiables. Añádelas manualmente usando el original y el texto.');
  if(!await confirmDialog('Revisar líneas',`Se añadirán ${parsed.length} líneas propuestas. Verifica cantidades y precios antes de guardar.`,'Añadir propuestas'))return;
  $('#noteLines').insertAdjacentHTML('beforeend',parsed.map(costLineTemplate).join(''));$$('.cost-line').forEach(suggestLine);
  const date=text.match(/\b(\d{2})[\/-](\d{2})[\/-](\d{4})\b/);if(date&&!note.id)$('#noteDate').value=`${date[3]}-${date[2]}-${date[1]}`;
  const number=text.match(/(?:albar[aàá]n?|albar[aàá])\s*(?:n[ºo°.]*)?\s*[:#-]?\s*([a-z0-9][a-z0-9\/-]{2,})/i);if(number&&!$('#noteNumber').value)$('#noteNumber').value=number[1];
 });
 $('#noteForm').onsubmit=e=>{e.preventDefault();costGuard(async()=>{
  if(readingNote)throw new Error('Espera a que termine la lectura OCR o cancélala');
  const lines=readCostLines();if(!lines.length||lines.some(l=>!l.description))throw new Error('Añade al menos una línea con descripción');
  for(const l of lines){if(l.quantity<0||l.price<0||l.discount<0||l.discount>100)throw new Error('Revisa cantidades, precios y descuentos');const item=costCatalog.find(c=>c.id===l.item_id);if(item&&item.data.code_id!==l.code_id)throw new Error('La partida debe pertenecer al código seleccionado');}
  const number=$('#noteNumber').value.trim(),company_id=$('#noteCompany').value;if(costNotes.some(n=>n.id!==note.id&&n.company_id===company_id&&n.number.toLowerCase()===number.toLowerCase()))throw new Error('Ya existe ese albarán del industrial');
  const payload={id:note.id,company_id,number,work_date:$('#noteDate').value,invoice:$('#noteInvoice').value,invoice_date:$('#noteInvoiceDate').value||null,info:$('#noteInfo').value,lines,attachments};
  $('#saveNote').disabled=true;
  try{for(const meta of attachments){const file=rawFiles.get(meta.id);if(!file)continue;const ext=file.type==='application/pdf'?'pdf':file.type.split('/')[1];const path=`${currentProjectId}/${profile.id}/${costId()}.${ext}`;const{error}=await supabase.storage.from('work-documents').upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;meta.path=path;rawFiles.delete(meta.id);}
   await costSave('delivery_notes',payload);closeModal();await renderCosts();toast('Albarán guardado');
  }finally{if($('#saveNote'))$('#saveNote').disabled=false;}
 });};
}
function parseOCRText(text){
 const rows=[];
 const parseNumber=value=>{let v=String(value).trim();if(v.includes(',')&&v.includes('.'))v=v.lastIndexOf(',')>v.lastIndexOf('.')?v.replace(/\./g,'').replace(',','.'):v.replace(/,/g,'');else v=v.replace(',','.');const n=Number(v);if(!Number.isFinite(n))throw new Error('Número OCR ambiguo');return n;};
 for(const raw of String(text).split(/\n/)){
  const line=raw.trim();if(!line||/^(?:total|subtotal|base imponible|iva|importe total|suma)\b/i.test(line))continue;
  let description,quantity,price,total,unit='ud';
  const parts=line.split(/\t+|\s*;\s*|\s{2,}/).filter(Boolean);
  const number=/^-?\d[\d.,]*$/;
  if(parts.length>=3&&number.test(parts.at(-1))&&number.test(parts.at(-2))){
   if(parts.length>=4&&number.test(parts.at(-3))){description=parts.slice(0,-3).join(' ');quantity=parseNumber(parts.at(-3));price=parseNumber(parts.at(-2));total=parseNumber(parts.at(-1));}
   else {description=parts.slice(0,-2).join(' ');quantity=parseNumber(parts.at(-2));price=parseNumber(parts.at(-1));}
  }else{
   const m=line.match(/^(.*?)\s+(-?\d[\d.,]*)\s+(?:(kg|ud|uds|m2|m3|m|h|t|l)\s+)?(\d[\d.,]*)(?:\s+(-?\d[\d.,]*))?\s*(?:€|EUR)?$/i);
   if(!m)continue;description=m[1];quantity=parseNumber(m[2]);unit=m[3]||'ud';price=parseNumber(m[4]);if(m[5])total=parseNumber(m[5]);
  }
  if(!description||!/[a-záéíóúàèòç]/i.test(description)||price<0)continue;
  if(total!==undefined&&Math.abs(Math.abs(total)-Math.abs(quantity*price))>0.03)continue;
  const isReturn=quantity<0||total<0||/devoluci[oó]|retorn/i.test(description);
  rows.push({description,quantity:Math.abs(quantity),price,unit,discount:0,direction:isReturn?'return':'delivery',type:'material',origin:'unassigned'});
 }return rows.slice(0,500);
}
async function localOCR(file,bytes,progress){
 if(location.protocol==='file:')throw new Error('La lectura OCR necesita abrir la app por HTTPS o desde el servidor local; no funciona en el HTML de vista previa.');
 const root=new URL('./ocr/',location.href).href;
 let pdf=null;
 async function recognize(image){
  if(ocrCancelled)throw new Error('Lectura cancelada');
  if(!window.Tesseract)await new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=root+'tesseract.min.js';s.onload=resolve;s.onerror=()=>reject(new Error('Faltan recursos OCR locales. Publica la carpeta ocr completa.'));document.head.append(s);});
  if(!activeOCR)activeOCR=await Tesseract.createWorker(['spa','cat'],1,{workerPath:root+'worker.min.js',corePath:root+'tesseract-core-lstm.wasm.js',langPath:root,workerBlobURL:false,logger:m=>progress(`${m.status} ${Math.round((m.progress||0)*100)} %`)});
  if(ocrCancelled)throw new Error('Lectura cancelada');
  const result=await activeOCR.recognize(image);return result.data.text;
 }
 try{
  if(file.type!=='application/pdf')return await recognize(file);
  const pdfjs=await import(root+'pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc=root+'pdf.worker.mjs';
  pdf=await pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true,standardFontDataUrl:root+'standard_fonts/'}).promise;
  if(pdf.numPages>5)throw new Error('Divide el PDF: máximo 5 páginas por lectura');
  let text='';for(let i=1;i<=pdf.numPages;i++){
   if(ocrCancelled)throw new Error('Lectura cancelada');progress(`Página ${i} de ${pdf.numPages}`);
   const page=await pdf.getPage(i);const content=await page.getTextContent();let pageText='';let lastY=null;
   for(const item of content.items){if(lastY!==null&&Math.abs(item.transform[5]-lastY)>3)pageText+='\n';else if(pageText)pageText+='  ';pageText+=item.str;lastY=item.transform[5];}
   if(pageText.trim().length<30){const vp=page.getViewport({scale:1.6});if(vp.width*vp.height>12000000)throw new Error('Página demasiado grande para OCR móvil');const canvas=document.createElement('canvas');canvas.width=vp.width;canvas.height=vp.height;await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;pageText=await recognize(canvas);canvas.width=0;canvas.height=0;}
   text+=pageText+'\n';page.cleanup();
  }return text;
 }finally{if(activeOCR){await activeOCR.terminate();activeOCR=null;}if(pdf)await pdf.destroy();}
}

function lineAmount(l){return Math.round(l.quantity*l.price*(1-l.discount/100)*100)/100*(l.direction==='return'?-1:1);}
function costRange(){const from=$('#costFrom').value,to=$('#costTo').value;if(!from||!to||from>to)throw new Error('Revisa las fechas');return {from,to};}
function costBook(name,sheets){const wb=XLSX.utils.book_new();for(const s of sheets){const rows=s.rows.length?s.rows:[{Información:'Sin datos'}];const normalized=rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,['Fecha','DATA','DATA FACTURA'].includes(key)&&/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(value+'T00:00:00'):value])));const ws=XLSX.utils.json_to_sheet(normalized,{dateNF:'dd/mm/yyyy'});ws['!cols']=Object.keys(rows[0]).map(k=>({wch:Math.max(16,Math.min(45,k.length+4))}));for(const a of Object.keys(ws)){if(a[0]==='!')continue;if(ws[a].t==='s'){delete ws[a].f;}if(/^[A-Z]+1$/.test(a))ws[a].s={font:{bold:true,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'8E153C'}}};}XLSX.utils.book_append_sheet(wb,ws,s.name);}XLSX.writeFile(wb,name+'.xlsx');}
function exportCostNotes(){const {from,to}=costRange();const rows=costNotes.filter(n=>n.work_date>=from&&n.work_date<=to).flatMap(n=>n.lines.filter(l=>isAdmin()||l.type!=='labor').map(l=>({EMPRESA:companies.find(c=>c.id===n.company_id)?.name||'',albarà:n.number,'MES I ANY':n.work_date.slice(0,7),DATA:n.work_date,'CODI IMPUTACIÓ':l.code_id?costLabel(l.code_id):'PENDIENTE',DESCRIPCIÓ:l.description,UNITATS:l.quantity*(l.direction==='return'?-1:1),PREU:l.price,IMPORT:lineAmount(l),FACTURA:n.invoice||'','DATA FACTURA':n.invoice_date||'','INFO ADICIONAL':[n.info,l.unit,l.type,l.discount?'Descuento '+l.discount+'%':'',!l.code_id?'No contabilizado; propuesta pendiente':''].filter(Boolean).join(' · ')})));
 // La excepción de ver precios en originales no autoriza un Excel de mano de obra al encargado.
 const safe=rows;
 costBook('Albaranes_'+from+'_'+to,[{name:'Albaranes',rows:safe}]);}
async function valueCostEntry(entry){
 if(!isAdmin())throw new Error('Solo el jefe puede valorar');
 if(CLOUD){const{data,error}=await supabase.rpc('cost_value_entry',{p_entry:entry.id});if(error)throw error;return data;}
 let pending=false;const rows=[];let known_total=0;
 for(const t of entryTeams(entry)){
  if(t.mode==='closed'){rows.push({team:t.name,code_id:t.code_id,closed:true});continue;}
  if(t.mode!=='hours'||!t.code_id||!t.labor?.length){pending=true;rows.push({team:t.name,pending:'Sin horas/categorías/código'});continue;}
  for(const l of t.labor){const rate=costPrivate.filter(r=>r.kind==='rate'&&r.data.company_id===entry.company_id&&r.data.category_id===l.category_id&&r.data.start<=entry.work_date).sort((a,b)=>b.data.start.localeCompare(a.data.start))[0];if(!rate){pending=true;rows.push({team:t.name,code_id:t.code_id,category_id:l.category_id,pending:'Sin tarifa vigente'});continue;}const amount=Math.round(l.count*l.hours*rate.data.price*100)/100;known_total+=amount;rows.push({team:t.name,code_id:t.code_id,category_id:l.category_id,count:l.count,hours:l.hours,rate:rate.data.price,amount});}
 }
 const old=costPrivate.find(r=>r.kind==='valuation'&&r.data.entry_id===entry.id);await costSave('cost_private',{id:old?.id,kind:'valuation',label:entry.id,data:{entry_id:entry.id,fingerprint:JSON.stringify(entry.teams),date:entry.work_date,rows,known_total,pending}});return{pending,rows,known_total};
}
async function costReportRows(from,to){if(!isAdmin())throw new Error('Solo el jefe puede consultar costes');if(CLOUD){const{data,error}=await supabase.rpc('cost_report',{p_project:currentProjectId,p_from:from,p_to:to});if(error)throw error;return data;}
 return entries.filter(e=>e.project_id===currentProjectId&&e.work_date>=from&&e.work_date<=to).map(e=>{const v=costPrivate.find(x=>x.kind==='valuation'&&x.data.entry_id===e.id);return{id:e.id,date:e.work_date,company_id:e.company_id,valid:Boolean(v&&v.data.fingerprint===JSON.stringify(e.teams)),valuation:v?.data||null};});}
async function openCostReport(){
 if(!isAdmin())throw new Error('Solo el jefe puede consultar costes');const{from,to}=costRange();let report=await costReportRows(from,to);
 openModal(`${sheetHeader('Valoración y presupuesto','Privado del jefe · neto sin IVA')}<div class="form"><p>Valora los partes para conservar la tarifa aplicada. Un cambio de horas deja la valoración pendiente. Cambiar tarifas no recalcula históricos aprobados. Las certificaciones se suman una vez por su importe del periodo.</p><button id="exportEconomic" class="primary-btn">Excel económico</button>${report.map(r=>`<div class="docs-section"><strong>${esc(r.date)} · ${esc(companies.find(c=>c.id===r.company_id)?.name||'Industrial')}</strong><p>${(!r.valid||!r.valuation)?'Pendiente de valoración o modificado':r.valuation?.pending?'Coste INCOMPLETO · conocido: '+euro(r.valuation.known_total):'Valorado · horas: '+euro(r.valuation.known_total)}</p><button data-value-entry="${r.id}">Valorar / corregir explícitamente</button></div>`).join('')}</div>`);
 $$('[data-value-entry]').forEach(b=>b.onclick=()=>costGuard(async()=>{const e=entries.find(e=>e.id===b.dataset.valueEntry);if(!e)throw new Error('Parte no cargado');if(!await confirmDialog('Valorar parte','Aplicará las tarifas vigentes en la fecha del trabajo. Si ya estaba valorado, sustituirá expresamente su valoración.','Confirmar valoración'))return;await valueCostEntry(e);await loadCosts(true);await openCostReport();}));
 $('#exportEconomic').onclick=()=>costGuard(async()=>{report=await costReportRows(from,to);const cumulative=await costReportRows('1900-01-01',to);exportEconomic(report,from,to,cumulative);});
}
function exportEconomic(report,from,to,cumulative=report){
 if(!isAdmin())throw new Error('Solo el jefe puede exportar costes');
 const hours=[];const totals=new Map();const sum=(id,type,amount)=>{const k=id||'SIN CODIGO';const r=totals.get(k)||{code:id,material:0,labor:0,other:0,budget_material:0,budget_labor:0,budget_other:0};r[type]+=amount;totals.set(k,r);};
 for(const e of report){if(!e.valid||!e.valuation){hours.push({Fecha:e.date,Industrial:companies.find(c=>c.id===e.company_id)?.name||'',Estado:'PENDIENTE: sin valoración vigente',Importe:''});continue;}for(const r of e.valuation.rows){hours.push({Fecha:e.date,Industrial:companies.find(c=>c.id===e.company_id)?.name||'',Equipo:r.team,Codigo:costLabel(r.code_id),Categoria:costLabel(r.category_id),Personas:r.count??'',Horas_persona:r.hours??'',Tarifa:r.rate??'',Importe:r.amount??'',Estado:r.pending|| (r.closed?'Precio cerrado; valorar por certificación':'Valorado')});}}
 for(const e of cumulative)if(e.valid&&e.valuation)for(const r of e.valuation.rows)if(r.amount!==undefined)sum(r.code_id,'labor',r.amount);
 const notes=costNotes.filter(n=>n.work_date<=to);let pendingLines=0;const refs=[];
 for(const n of notes)for(const l of n.lines){if(l.type==='labor'){refs.push({Albaran:n.number,Descripcion:l.description,Importe:lineAmount(l),Nota:'Referencia documental excluida: usar horas o certificación, nunca sumar dos veces'});continue;}if(!l.code_id){pendingLines++;continue;}sum(l.code_id,l.type==='material'?'material':'other',lineAmount(l));}
 const certificates=costPrivate.filter(r=>r.kind==='certificate'&&r.data.approved&&r.data.date<=to);
 for(const r of certificates)sum(r.data.code_id,r.data.type,r.data.amount);
 for(const r of costPrivate.filter(r=>r.kind==='budget'))sum(r.data.code_id,'budget_'+r.data.type,r.data.quantity*r.data.price);
 const incomplete=pendingLines>0||cumulative.some(r=>!r.valid||r.valuation?.pending);
 const summary=[...totals.values()].map(r=>({Codigo:costLabel(r.code),Material:r.material,Mano_obra:r.labor,Otros:r.other,Total_conocido:r.material+r.labor+r.other,Presupuesto_material:r.budget_material,Presupuesto_mano_obra:r.budget_labor,Presupuesto_otros:costPrivate.some(b=>b.kind==='budget'&&b.data.code_id===r.code&&b.data.type==='other')?r.budget_other:'Sin presupuesto comparable','Comparacion':`Coste acumulado hasta ${to} frente al presupuesto total`,'Desviacion_material':r.material-r.budget_material,'Desviacion_mano_obra':r.labor-r.budget_labor,'Estado':incomplete?'INCOMPLETO: revisar pendientes':'Coste registrado; revisar certificaciones y documentos','Partida':'Agrupado por código; no repartir sin desglose'}));
 costBook('Economico_'+from+'_'+to,[{name:'Mano de obra',rows:hours},{name:'Por codigo',rows:summary},{name:'Certificaciones',rows:certificates.map(r=>({Referencia:r.label,Fecha:r.data.date,Codigo:costLabel(r.data.code_id),Tipo:r.data.type,Importe:r.data.amount}))},{name:'MO documental excluida',rows:refs},{name:'Advertencias',rows:[{Aviso:'Mano de obra: detalle del periodo seleccionado. Resumen por código y certificaciones: acumulados hasta la fecha final.'},{Aviso:'Pendientes sin imputar: '+pendingLines},{Aviso:'El total conocido no equivale a un coste completo si faltan tarifas, valoraciones o imputaciones.'},{Aviso:'Las certificaciones deben contener importes del periodo, nunca acumulados; no duplicar con albaranes.'},{Aviso:'El diario cuenta asignaciones por equipo, no personas únicas identificadas.'}]}]);
}
