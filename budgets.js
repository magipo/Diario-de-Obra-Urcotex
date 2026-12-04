/* Presupuestos aceptados: metadatos y objetos privados, exclusivamente para jefes. */
async function setupCompanyBudgets(companyId){
 const host=document.querySelector('#companyBudgetsEditor');if(!host||!isAdmin())return;
 host.innerHTML='<h3>Presupuestos aceptados</h3><p class="optional">Documentos privados del jefe. PDF o Excel (.xlsx / .xls), máximo 10 MB por archivo. No se importan partidas ni se calculan costes automáticamente.</p>';
 if(!companyId){host.insertAdjacentHTML('beforeend','<p>Guarda primero el industrial. Después, vuelve a editar su ficha para adjuntar el presupuesto aceptado.</p>');return;}
 const pid=currentProjectId, user=profile.id;
 const localKey='urcotex-accepted-budgets-v1';
 const readLocal=()=>JSON.parse(localStorage.getItem(localKey)||'[]');
 const ready=()=>isAdmin()&&profile?.id===user&&currentProjectId===pid&&host.isConnected;
 const list=document.createElement('div');host.appendChild(list);
 const input=document.createElement('input');input.type='file';input.accept='.pdf,.xlsx,.xls';input.setAttribute('aria-label','Adjuntar presupuesto aceptado');host.appendChild(input);
 const status=document.createElement('p');status.className='optional';status.setAttribute('role','status');host.appendChild(status);
 async function refresh(){
  let rows;
  if(CLOUD){const {data,error}=await supabase.from('company_budgets').select('*').eq('project_id',pid).eq('company_id',companyId).order('created_at',{ascending:false});if(error)throw error;rows=data;}
  else rows=readLocal().filter(r=>r.company_id===companyId&&r.project_id===pid);
  if(!ready())return;
  list.replaceChildren();
  if(!rows.length)list.textContent='No hay presupuestos adjuntos.';
  for(const row of rows){const wrap=document.createElement('div');wrap.className='list-row';const title=document.createElement('span');title.className='grow';title.textContent=row.name;wrap.appendChild(title);
   const open=document.createElement('button');open.type='button';open.className='row-button';open.textContent='Descargar';wrap.appendChild(open);
   open.onclick=async()=>{if(!ready())return;try{let url;if(CLOUD){const {data,error}=await supabase.storage.from('accepted-budgets').download(row.path);if(error)throw error;url=URL.createObjectURL(data);}else url=row.data_url;
    if(!ready()){if(CLOUD)URL.revokeObjectURL(url);return;}const a=document.createElement('a');a.href=url;a.download=row.name;document.body.appendChild(a);a.click();a.remove();if(CLOUD)setTimeout(()=>URL.revokeObjectURL(url),60000);
   }catch(e){toast('No se pudo descargar: '+e.message,true);}};
   const remove=document.createElement('button');remove.type='button';remove.className='row-button danger';remove.textContent='Eliminar';wrap.appendChild(remove);
   remove.onclick=async()=>{if(!ready()||!confirm('¿Eliminar este presupuesto aceptado?'))return;remove.disabled=true;try{
    if(CLOUD){const {error}=await supabase.from('company_budgets').delete().eq('id',row.id);if(error)throw error;const result=await supabase.storage.from('accepted-budgets').remove([row.path]);if(result.error)toast('Referencia eliminada; el archivo requiere limpieza en Storage.',true);}
    else localStorage.setItem(localKey,JSON.stringify(readLocal().filter(r=>r.id!==row.id)));
    await refresh();
   }catch(e){toast(e.message,true);}finally{remove.disabled=false;}};
   list.appendChild(wrap);
  }
 }
 input.onchange=async()=>{if(!ready())return;const file=input.files[0];if(!file)return;
  const ext=file.name.split('.').pop().toLowerCase();const types={pdf:'application/pdf',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xls:'application/vnd.ms-excel'};
  if(!types[ext]||file.size===0||file.size>10485760){toast('Selecciona PDF o Excel de hasta 10 MB, no vacío.',true);input.value='';return;}
  if(!CLOUD&&file.size>1048576){toast('En la vista de prueba el límite es 1 MB por archivo.',true);input.value='';return;}
  input.disabled=true;status.textContent='Guardando documento…';let uploadedPath=null;
  try{
   const id=crypto.randomUUID(),path=`${pid}/${companyId}/${id}.${ext}`;
   if(CLOUD){const {error}=await supabase.storage.from('accepted-budgets').upload(path,file,{contentType:types[ext],upsert:false});if(error)throw error;uploadedPath=path;
    const result=await supabase.from('company_budgets').insert({id,project_id:pid,company_id:companyId,name:file.name,path,size:file.size,mime:types[ext]});if(result.error)throw result.error;
   }else{const data_url=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('No se pudo leer el archivo'));r.readAsDataURL(file);});const rows=readLocal();rows.push({id,company_id:companyId,project_id:pid,name:file.name,data_url,size:file.size,created_at:new Date().toISOString()});localStorage.setItem(localKey,JSON.stringify(rows));}
   status.textContent='Presupuesto guardado. No necesitas volver a guardar la ficha.';await refresh();
  }catch(e){if(uploadedPath)await supabase.storage.from('accepted-budgets').remove([uploadedPath]);status.textContent='No se ha guardado: '+e.message;}
  finally{input.disabled=false;input.value='';}
 };
 try{await refresh();}catch(e){status.textContent='No se pueden cargar los presupuestos. Comprueba la actualización SQL: '+e.message;input.disabled=true;}
}
