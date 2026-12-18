'use strict';
/* Dictado opcional mediante SpeechRecognition del navegador. Sin grabación propia. */
let taskDictationSession=null;
function taskDictationControls(){
 const supported=Boolean(window.SpeechRecognition||window.webkitSpeechRecognition);
 return `<div class="task-dictation"><div class="dictation-actions"><label>Idioma del dictado<select class="dictation-language" aria-label="Idioma del dictado"><option value="es-ES">Castellano</option><option value="ca-ES">Català</option></select></label><button type="button" class="dictation-start" ${supported?'':'disabled'}>🎤 Dictar tareas</button><button type="button" class="dictation-stop" disabled>Detener</button></div><small class="dictation-status" role="status" aria-live="polite">${supported?'Revisa el texto antes de guardar. El navegador puede enviar el audio a un servicio externo.':'Este navegador no ofrece dictado compatible. Escribe las tareas o usa el micrófono del teclado del móvil.'}</small></div>`;
}
function stopTaskDictation(discard=false){
 const s=taskDictationSession;if(!s)return;
 if(discard){s.cancelled=true;taskDictationSession=null;try{s.recognition.abort();}catch{}s.reset();}
 else{try{s.recognition.stop();}catch{s.reset();taskDictationSession=null;}}
}
async function startTaskDictation(card){
 if(taskDictationSession){toast('Detén primero el dictado en curso.',true);return;}
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
 if(!Recognition)return toast('Usa el teclado o su micrófono: navegador no compatible.',true);
 const allowed=await confirmDialog('Dictar tareas','El navegador puede enviar el audio a un servicio externo para transcribirlo. La aplicación no graba ni almacena el audio. Evita dictar datos sensibles; revisa el texto antes de guardar.','Activar micrófono');
 if(!allowed||!card.isConnected||taskDictationSession)return;
 const field=card.querySelector('.team-tasks'),host=card.querySelector('.task-dictation'),status=host.querySelector('.dictation-status'),start=host.querySelector('.dictation-start'),stop=host.querySelector('.dictation-stop'),language=host.querySelector('select');
 const recognition=new Recognition();recognition.lang=language.value;recognition.continuous=true;recognition.interimResults=false;recognition.maxAlternatives=1;
 const session={recognition,field,cancelled:false,seen:new Set(),reset(){start.disabled=false;stop.disabled=true;language.disabled=false;field.readOnly=false;}};
 taskDictationSession=session;field.readOnly=true;start.disabled=true;stop.disabled=false;language.disabled=true;
 const valid=()=>taskDictationSession===session&&!session.cancelled&&card.isConnected;
 recognition.onstart=()=>{if(valid())status.textContent='Escuchando… Habla y pulsa Detener al terminar.';};
 recognition.onresult=event=>{
  if(!valid())return;
  for(let i=event.resultIndex;i<event.results.length;i++){
   const result=event.results[i];if(!result.isFinal||session.seen.has(i))continue;session.seen.add(i);
   const text=String(result[0]?.transcript||'').trim();if(!text)continue;
   const prefix=field.value&&!/\s$/.test(field.value)?' ':'';field.value+=prefix+text;
   field.dispatchEvent(new Event('input',{bubbles:true}));
  }
 };
 recognition.onerror=e=>{if(!valid())return;session.error=true;const messages={'not-allowed':'Permiso de micrófono denegado. Revisa los permisos del navegador.','service-not-allowed':'El navegador no permite su servicio de dictado.','audio-capture':'No se ha podido acceder al micrófono.','no-speech':'No se ha detectado voz. Puedes volver a intentarlo.','network':'El servicio de dictado no está disponible. Comprueba la conexión.','language-not-supported':'Este servicio no admite el idioma seleccionado. Prueba otro idioma o escribe las tareas.','aborted':'Dictado detenido.'};status.textContent=messages[e.error]||'No se ha podido completar el dictado. Puedes escribir las tareas.';};
 recognition.onend=()=>{if(taskDictationSession!==session)return;taskDictationSession=null;session.reset();if(!session.error)status.textContent='Dictado finalizado. Revisa y corrige el texto antes de guardar.';};
 try{status.textContent='Activando micrófono…';recognition.start();}catch(e){taskDictationSession=null;session.reset();status.textContent='No se pudo iniciar el dictado. Comprueba el micrófono y el navegador.';}
}
document.addEventListener('click',e=>{
 const start=e.target.closest('.dictation-start');if(start){startTaskDictation(start.closest('.team-card')).catch(error=>toast(error.message,true));return;}
 if(e.target.closest('.dictation-stop'))stopTaskDictation();
});
// Cancelar antes de guardar o de sustituir el formulario evita resultados tardíos.
document.addEventListener('submit',e=>{if(e.target.id==='entryForm'&&taskDictationSession){e.preventDefault();e.stopImmediatePropagation();stopTaskDictation();toast('Espera a que termine el dictado, revisa el texto y vuelve a guardar.',true);}},true);
window.addEventListener('pagehide',()=>stopTaskDictation(true));
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopTaskDictation(true);});
