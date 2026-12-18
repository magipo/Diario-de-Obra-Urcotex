'use strict';

/* Diario de Obra · PWA multiobra y multiusuario
   Modo DEMO: usuarios/datos en localStorage, solo para probar la interfaz.
   Modo NUBE: Clerk para identidad y Supabase para datos/permisos RLS. */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;' }[c]));
const uid = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;
const COLORS = ['#8e153c','#434960','#75777b','#a61b4d','#6e7280','#9a6b7d','#3d6f73','#b37a45'];
const BRAND = { burgundy: '8E153C', dark: '434960', soft: 'F4E9ED', gray: '75777B', white: 'FFFFFF' };
const cfg = window.OBRA_CONFIG || {};
const CLERK_ENABLED = Boolean(cfg.clerkPublishableKey);
const CLOUD = Boolean(CLERK_ENABLED && cfg.supabaseUrl && cfg.supabaseAnonKey);
const clerk = CLOUD ? new window.ClerkLib.Clerk(cfg.clerkPublishableKey) : null;
let clerkInitialized = false;

// El token de Clerk se inyecta en cada petición a Supabase.
const supabase = CLOUD ? window.SupabaseLib.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
  accessToken: async () => clerk.session ? await clerk.session.getToken() : null
}) : null;

function clerkFrontendApi() {
  try { return atob(cfg.clerkPublishableKey.split('_')[2]).replace(/\$$/, '').replace(/\/$/, ''); }
  catch { return ''; }
}

async function invokeAdminUsers(body) {
  const token = await clerk.session?.getToken();
  if (!token) throw new Error('Sesión de Clerk no válida');
  const { data, error } = await supabase.functions.invoke('admin-users', {
    body,
    headers: { Authorization: `Bearer ${token}` }
  });
  if (error) {
    let message = error.message;
    try {
      const context = await error.context?.json?.();
      if (context?.error) message = context.error;
    } catch {}
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

async function initClerk() {
  if (!CLOUD || clerkInitialized) return;
  const domain = clerkFrontendApi();
  if (!domain) throw new Error('La clave pública de Clerk no es válida');
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://${domain}/npm/@clerk/ui@1/dist/ui.browser.js`;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = resolve;
    script.onerror = () => reject(new Error('No se pudo cargar la interfaz de Clerk'));
    document.head.appendChild(script);
  });
  await clerk.load({
    ui: { ClerkUI: window.__internal_ClerkUICtor },
    localization: window.ClerkLib.esES,
    appearance: {
      variables: {
        colorPrimary: '#8e153c',
        colorText: '#2f292d',
        colorTextSecondary: '#75777b',
        colorBackground: '#ffffff',
        borderRadius: '12px',
        fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif"
      },
      elements: {
        card: { boxShadow: 'none', border: '0', padding: '0' },
        rootBox: { width: '100%' },
        headerTitle: { display: 'none' },
        headerSubtitle: { display: 'none' },
        socialButtonsBlockButton: { minHeight: '46px' },
        formButtonPrimary: {
          background: 'linear-gradient(135deg, #8e153c, #74102f)',
          minHeight: '48px',
          fontSize: '14px',
          fontWeight: '700'
        },
        formFieldInput: { minHeight: '47px', borderColor: '#e8e2e5' },
        footerActionLink: { color: '#8e153c' }
      }
    }
  });
  clerkInitialized = true;
}

let session = null; // { user: {id,username,name,role,active}, token }
let profile = null;
let projects = [];
let members = [];
let users = [];
let companies = [];
let entries = [];
let currentProjectId = localStorage.getItem('obra-current-project') || '';
let selectedDate = todayISO();
let currentView = 'diary';
let loading = false;
let deferredInstall = null;

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function parseISO(value) { const [y,m,d] = value.split('-').map(Number); return new Date(y,m-1,d); }
function prettyDate(value, opts = { weekday:'long', day:'numeric', month:'long' }) {
  return new Intl.DateTimeFormat('es-ES', opts).format(parseISO(value));
}
function isAdmin() { return profile?.role === 'admin'; }
function project() { return projects.find(p => p.id === currentProjectId) || null; }
function company(id) { return companies.find(c => c.id === id); }
function entryCompany(entry) { return entry.company?.name || company(entry.company_id)?.name || entry.companyName || 'Industrial'; }
function entryTrade(entry) { return entry.company?.trade || company(entry.company_id)?.trade || entry.companyTrade || ''; }
function safeColor(value) { return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : COLORS[0]; }
function entryColor(entry) { return safeColor(entry.company?.color || company(entry.company_id)?.color || entry.companyColor); }
function entryTeams(entry) {
  let source = entry?.teams;
  if (typeof source === 'string') {
    try { source = JSON.parse(source); } catch { source = []; }
  }
  const raw = Array.isArray(source) ? source : [];
  if (raw.length) {
    return raw.map((team, index) => ({
      ...team,
      id: team.id || `team-${index + 1}`,
      name: String(team.name || `Equipo ${index + 1}`),
      workers: Math.max(0, Number(team.workers) || 0),
      tasks: String(team.tasks || ''),
      incidents: String(team.incidents || '')
    }));
  }
  // Compatibilidad con partes anteriores al modelo de equipos.
  return [{
    id: 'team-1',
    name: 'Equipo 1',
    workers: Math.max(0, Number(entry?.workers) || 0),
    tasks: String(entry?.tasks || ''),
    incidents: String(entry?.incidents || '')
  }];
}
function entryWorkers(entry) {
  return entryTeams(entry).reduce((sum, team) => sum + team.workers, 0);
}
function entryTasksText(entry) {
  return entryTeams(entry).map(team => team.tasks).filter(Boolean).join(' · ');
}
function entryHasIncidents(entry) {
  return entryTeams(entry).some(team => team.incidents.trim());
}
function entryIncidentsText(entry) {
  return entryTeams(entry)
    .filter(team => team.incidents.trim())
    .map(team => `${team.name}: ${team.incidents.trim()}`)
    .join(' | ');
}
function creatorName(entry) {
  if (entry.creator?.full_name) return entry.creator.full_name;
  const user = getUsers().find(u => u.id === entry.created_by);
  return user?.full_name || 'equipo de obra';
}
function dayEntries(date = selectedDate, projectId = currentProjectId) {
  return entries.filter(e => e.work_date === date && e.project_id === projectId)
    .sort((a,b) => (a.created_at || '').localeCompare(b.created_at || ''));
}
function saveCurrentProject() { localStorage.setItem('obra-current-project', currentProjectId); }
function toast(message, error = false) {
  const el = document.createElement('div');
  el.className = 'toast';
  if (error) el.style.background = '#a73342';
  el.textContent = message;
  $('#toastContainer').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function setBusy(value, message = '') {
  loading = value;
  const el = $('#globalLoader');
  el.classList.toggle('hidden', !value);
  if (message) $('#loaderText').textContent = message;
}
function openModal(content, nested = false) {
  const modal = $(nested ? '#submodal' : '#modal');
  modal.innerHTML = `<div class="sheet">${content}</div>`;
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  modal.scrollTop = 0;
}
function closeModal(nested = false) {
  const modal = $(nested ? '#submodal' : '#modal');
  if(modal.querySelector('#entryForm'))stopTaskDictation(true);
  modal.classList.add('hidden'); modal.innerHTML = '';
  if ($('#modal').classList.contains('hidden') && $('#submodal').classList.contains('hidden')) document.body.style.overflow = '';
}
function sheetHeader(title, subtitle = '') {
  return `<div class="sheet-head"><div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div><button class="close-btn" data-close aria-label="Cerrar">×</button></div>`;
}
function confirmDialog(title, message, label = 'Eliminar') {
  return new Promise(resolve => {
    openModal(`<div class="confirm-box" style="margin:auto"><h3 style="margin:0 0 8px;font:800 18px 'Helvetica Neue', Helvetica, Arial, sans-serif">${esc(title)}</h3><p style="margin:0 0 20px;color:var(--muted);font-size:13px;line-height:1.5">${esc(message)}</p><div class="confirm-actions"><button class="cancel" id="confirmCancel">Cancelar</button><button class="accept" id="confirmAccept">${esc(label)}</button></div></div>`, true);
    $('#confirmCancel').onclick = () => { closeModal(true); resolve(false); };
    $('#confirmAccept').onclick = () => { closeModal(true); resolve(true); };
  });
}

/* ----------------------------- Autenticación ----------------------------- */
function showAuth() {
  $('#appShell').classList.add('hidden');
  $('#authScreen').classList.remove('hidden');
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  window.scrollTo(0, 0);
  renderDemoAccess();
  if (CLOUD) {
    $('#clerkSignIn').classList.add('hidden');
    $('#authForm').classList.remove('hidden');
    $('#authSwitch').classList.add('hidden');
    $('#authModeTitle').textContent = 'Accede a tus obras';
    $('#authSubmit').textContent = 'Entrar';
    $('#authUsername').required = true;
    $('#authPassword').required = true;
    $('#authPassword').closest('.field').classList.remove('hidden');
    $('#authSubmit').disabled = !clerkInitialized;
    if (clerkInitialized) $('#authLoading')?.remove();
    if (!clerkInitialized) {
      $('#authSubmit').disabled = true;
      $('#authLoading')?.remove();
      $('#authForm').insertAdjacentHTML('beforeend', '<small class="optional" id="authLoading">Cargando acceso seguro…</small>');
      initClerk().then(() => {
        attachClerkSessionListener();
        $('#authSubmit').disabled = false;
        $('#authLoading')?.remove();
      }).catch(error => showClerkLoadError(error));
    }
  } else {
    $('#clerkSignIn').classList.add('hidden');
    $('#authForm').classList.remove('hidden');
    $('#authSwitch').classList.add('hidden');
    $('#authModeTitle').textContent = 'Acceso de demostración';
    $('#authSubmit').textContent = 'Entrar en la demo';
    $('#authUsername').required = true;
    $('#authPassword').required = false;
    $('#authPassword').closest('.field').classList.add('hidden');
  }
}

function showClerkLoadError(error) {
  const loading = $('#authLoading');
  if (loading) {
    loading.innerHTML = '<span>No se pudo cargar el acceso seguro. Comprueba la conexión.</span> <button class="btn btn-secondary" type="button" id="retryClerk">Reintentar acceso</button>';
    $('#retryClerk').onclick = async () => {
      loading.textContent = 'Cargando acceso seguro…';
      try {
        await initClerk();
        attachClerkSessionListener();
        if (clerk.session) { await enterCloudApp(); return; }
        showAuth();
      } catch (retryError) {
        showClerkLoadError(retryError);
      }
    };
  }
  toast(error?.message || 'No se pudo cargar Clerk', true);
}
function renderDemoAccess() {
  const box = $('#demoAccess');
  if (CLOUD) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.innerHTML = `<strong>Modo demostración</strong><span>Elige un perfil para probar la aplicación:</span>
    <div class="demo-buttons">
      <button data-demo="admin">Jefe de obra<small>Administra todo</small></button>
      <button data-demo="manager">Encargado<small>Obras asignadas</small></button>
    </div><small>Los datos se guardan solo en este navegador.</small>`;
}
async function signOut() {
  if (CLOUD && clerk.session) await clerk.signOut();
  else localStorage.removeItem('obra-demo-session');
  session = null; profile = null; projects = []; members = []; companies = []; entries = [];
  currentProjectId = '';
  window.scrollTo(0, 0);
  showAuth();
}

/* --------------------------- Datos compartidos --------------------------- */
async function loadCloud() {
  const user = clerk.user;
  if (!user) throw new Error('Sesión no válida');
  const token = await clerk.session.getToken();
  if (!token) throw new Error('No se pudo obtener la sesión de Clerk');

  // Crea el perfil en el primer acceso. El primer usuario será jefe de obra.
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || user.fullName || user.username || '';
  const { data: prof, error: bootstrapError } = await supabase.rpc('bootstrap_profile', {
    p_username: user.username || '',
    p_full_name: fullName
  });
  if (bootstrapError) throw bootstrapError;
  if (!prof) throw new Error('No se encontró el perfil');

  profile = prof;
  session = { user: { id: user.id, username: user.username || prof.username }, token };
  if (!profile.active) {
    await clerk.signOut();
    profile = null;
    session = null;
    throw new Error('Tu usuario está desactivado. Habla con el jefe de obra.');
  }

  const [projectRes, memberRes, companyRes, entryRes] = await Promise.all([
    supabase.from('projects').select('*').order('name'),
    supabase.from('project_members').select('*'),
    supabase.from('companies').select('*').order('name'),
    supabase.from('daily_entries').select('*, company:companies(id,name,trade,color), creator:profiles!daily_entries_created_by_fkey(id,full_name)').order('work_date', { ascending:false }).limit(10000)
  ]);
  if (projectRes.error) throw projectRes.error;
  if (memberRes.error) throw memberRes.error;
  if (companyRes.error) throw companyRes.error;
  if (entryRes.error) throw entryRes.error;
  projects = projectRes.data || [];
  members = memberRes.data || [];
  companies = companyRes.data || [];
  entries = entryRes.data || [];

  if (profile.role === 'admin') {
    const { data: profileRows, error: profilesError } = await supabase.from('profiles').select('*').order('full_name');
    if (profilesError) throw profilesError;
    users = profileRows;
  } else {
    users = [profile];
  }
  if (currentProjectId && !projects.some(p => p.id === currentProjectId)) currentProjectId = projects[0]?.id || '';
  if (!currentProjectId && projects.length) currentProjectId = projects[0].id;
  saveCurrentProject();
}
function startDemoUser(user) {
  if (!user) return false;
  if (user.active === false) { toast('Este usuario está desactivado', true); return false; }
  const db = getDemoDB();
  profile = user;
  session = { user: { id: profile.id, username: profile.username }, token: 'demo' };
  localStorage.setItem('obra-demo-session', profile.id);
  projects = [...db.projects];
  members = [...db.members];
  companies = [...db.companies];
  entries = [...db.entries];
  if (profile.role === 'manager') {
    const allowed = members.filter(m => m.user_id === profile.id).map(m => m.project_id);
    projects = projects.filter(p => allowed.includes(p.id));
    companies = companies.filter(c => allowed.includes(c.project_id));
    entries = entries.filter(e => allowed.includes(e.project_id));
  }
  if (!projects.some(p => p.id === currentProjectId)) currentProjectId = projects[0]?.id || '';
  saveCurrentProject();
  return true;
}
function loadDemo(role = null) {
  const db = getDemoDB();
  const saved = role || localStorage.getItem('obra-demo-session');
  if (!saved) { showAuth(); return false; }
  const user = role
    ? db.users.find(u => u.role === role && u.active !== false)
    : (db.users.find(u => u.id === saved) || db.users.find(u => u.role === saved));
  if (!user) { localStorage.removeItem('obra-demo-session'); showAuth(); return false; }
  return startDemoUser(user);
}
function getDemoDB() {
  try {
    const saved = JSON.parse(localStorage.getItem('obra-demo-db-v2'));
    if (saved?.projects) {
      let changed = false;
      saved.users = (saved.users || []).map(user => {
        if (user.username || !user.email) return user;
        changed = true;
        return { ...user, username: String(user.email).split('@')[0].toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'usuario' };
      });
      if (changed) localStorage.setItem('obra-demo-db-v2', JSON.stringify(saved));
      return saved;
    }
  } catch {}
  const db = seedDemo();
  localStorage.setItem('obra-demo-db-v2', JSON.stringify(db));
  return db;
}
function saveDemoDB() {
  if (CLOUD) return;
  const old = getDemoDB();
  const otherProjects = old.projects.filter(p => !projects.some(x => x.id === p.id));
  const otherCompanies = old.companies.filter(c => !companies.some(x => x.id === c.id));
  const otherEntries = old.entries.filter(e => !entries.some(x => x.id === e.id));
  const db = {
    ...old,
    projects: [...otherProjects, ...projects],
    companies: [...otherCompanies, ...companies],
    entries: [...otherEntries, ...entries],
    members: isAdmin() ? [...old.members.filter(m => !projects.some(p => p.id === m.project_id)), ...members] : old.members,
    users: old.users
  };
  localStorage.setItem('obra-demo-db-v2', JSON.stringify(db));
}
function seedDemo() {
  const today = todayISO();
  const d = new Date(); d.setDate(d.getDate() - 1); const yesterday = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  return {
    users: [
      { id:'demo-admin', username:'jefe', full_name:'Carlos Martín', role:'admin', active:true },
      { id:'demo-manager', username:'laura', full_name:'Laura Gómez', role:'manager', active:true },
      { id:'demo-manager-2', username:'pedro', full_name:'Pedro Sánchez', role:'manager', active:true }
    ],
    projects: [
      { id:'project-1', name:'Rehabilitación Calle Mayor', code:'OB-024', location:'Madrid', active:true },
      { id:'project-2', name:'Viviendas Parque Norte', code:'OB-031', location:'Alcobendas', active:true }
    ],
    members: [
      { project_id:'project-1', user_id:'demo-manager' },
      { project_id:'project-2', user_id:'demo-manager-2' }
    ],
    companies: [
      { id:'company-1', project_id:'project-1', name:'Instalaciones García', trade:'Electricidad', color:'#8e153c', contact:'Javier', phone:'600111222', active:true },
      { id:'company-2', project_id:'project-1', name:'Estructuras Norte', trade:'Estructura', color:'#434960', contact:'Marta', phone:'600333444', active:true },
      { id:'company-3', project_id:'project-2', name:'Fontanería Rivas', trade:'Fontanería', color:'#75777b', contact:'Andrés', phone:'600555666', active:true }
    ],
    entries: [
      { id:'entry-demo-1', project_id:'project-1', work_date:today, company_id:'company-1', workers:3, tasks:'Equipo 1: Montaje de cuadros eléctricos en planta 2.\nEquipo 2: Cableado de alumbrado en planta 1.', incidents:'', teams:[{ id:'team-demo-1', name:'Equipo 1', workers:2, tasks:'Montaje de cuadros eléctricos en planta 2.', incidents:'' },{ id:'team-demo-2', name:'Equipo 2', workers:1, tasks:'Cableado de alumbrado en planta 1.', incidents:'' }], created_by:'demo-manager', created_at:new Date().toISOString() },
      { id:'entry-demo-2', project_id:'project-1', work_date:today, company_id:'company-2', workers:5, tasks:'Encofrado y ferralla de forjado en zona B.', incidents:'Retraso de 45 minutos por espera de grúa.', created_by:'demo-admin', created_at:new Date().toISOString() },
      { id:'entry-demo-3', project_id:'project-1', work_date:yesterday, company_id:'company-1', workers:2, tasks:'Canalizaciones empotradas en planta 1.', incidents:'', created_by:'demo-manager', created_at:new Date(Date.now()-86400000).toISOString() }
    ]
  };
}
function showApp() {
  if (typeof costLoadedProject !== 'undefined') { costLoadedProject=''; costPrivate=[];costCatalog=[];companyCategories=[];costNotes=[];costAvailable=false; }
  $('#authScreen').classList.add('hidden');
  $('#appShell').classList.remove('hidden');
  if (!currentProjectId && projects.length) currentProjectId = projects[0].id;
  renderAll();
  switchView('diary');
}

/* ------------------------------- Interfaz ------------------------------- */
function renderAll() {
  renderChrome();
  renderDiary();
  renderHistory();
  renderSettings();
}
function renderChrome() {
  const p = project();
  $('#headerProject').textContent = p?.name || 'Diario de obra';
  $('#headerSubtitle').textContent = `${profile?.full_name || ''} · ${isAdmin() ? 'Jefe de obra' : 'Encargado'}`;
  document.title = p ? `${p.name} · Diario de obra` : 'Diario de obra';
  $('#projectSwitcher').innerHTML = projects.length
    ? projects.map(p => `<option value="${p.id}" ${p.id === currentProjectId ? 'selected' : ''}>${esc(p.name)}${p.code ? ` · ${esc(p.code)}` : ''}</option>`).join('')
    : '<option value="">Sin obras disponibles</option>';
  $('#adminNav').classList.toggle('hidden', !isAdmin());
  $('#userAvatar').textContent = (profile?.full_name || profile?.username || '?').trim().charAt(0).toUpperCase();
}
function switchView(view) {
  if(view==='costs') view='diary';
  if (view === 'admin' && !isAdmin()) view = 'diary';
  currentView = view;
  $$('.view').forEach(v => v.classList.add('hidden'));
  $(`#view-${view}`).classList.remove('hidden');
  $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('#addEntry').classList.toggle('hidden', view !== 'diary' || !currentProjectId);
  if (view === 'history') renderHistory();
  if (view === 'settings') renderSettings();
  if (view === 'admin') renderAdmin();
  if (view === 'costs' && typeof renderCosts === 'function') renderCosts();
  window.scrollTo({ top:0, behavior:'instant' });
}
function renderDiary() {
  const entries = dayEntries();
  const workers = entries.reduce((sum,e) => sum + entryWorkers(e),0);
  const uniqueCompanies = new Set(entries.map(e => e.company_id)).size;
  const incidents = entries.filter(e => entryHasIncidents(e)).length;
  const isToday = selectedDate === todayISO();
  $('#selectedDateLabel').textContent = prettyDate(selectedDate);
  $('#todayPill').classList.toggle('hidden', !isToday);
  $('#datePicker').value = selectedDate;
  $('#totalWorkers').textContent = workers;
  $('#totalCompanies').textContent = uniqueCompanies;
  $('#totalIncidents').textContent = incidents;
  $('#entryCountLabel').textContent = entries.length ? `${entries.length} ${entries.length === 1 ? 'parte' : 'partes'}` : '';
  $('#diaryProjectName').textContent = project()?.name || 'Sin obra seleccionada';
  if (!currentProjectId) {
    $('#entriesList').innerHTML = `<div class="empty"><div class="empty-icon">▦</div><h3>No tienes obras asignadas</h3><p>${isAdmin() ? 'Crea tu primera obra desde Gestión para empezar a registrar partes.' : 'Pide al jefe de obra que te asigne una obra.'}</p>${isAdmin() ? '<button class="primary-btn" style="max-width:240px" id="emptyCreateProject">Crear obra</button>' : ''}</div>`;
    if (isAdmin()) $('#emptyCreateProject').onclick = () => switchView('admin');
    return;
  }
  if (!entries.length) {
    $('#entriesList').innerHTML = `<div class="empty"><div class="empty-icon">▤</div><h3>${isToday ? 'Hoy todavía no hay partes' : 'No hay partes este día'}</h3><p>Añade cada industrial y sus equipos. Cada equipo puede tener trabajadores y tareas diferentes.</p><button class="primary-btn" data-add-entry style="max-width:240px">Crear primer parte</button></div>`;
    return;
  }
  $('#entriesList').innerHTML = entries.map(entry => {
    const teams = entryTeams(entry);
    const totalWorkers = entryWorkers(entry);
    return `<article class="entry-card" style="--entry-color:${esc(entryColor(entry))}">
      <div class="entry-main"><div class="entry-color"></div><div class="entry-body">
        <div class="entry-top"><div><h3 class="entry-name">${esc(entryCompany(entry))}</h3>${entryTrade(entry) ? `<small style="color:var(--muted)">${esc(entryTrade(entry))}</small>` : ''}<small class="team-count-label">${teams.length} ${teams.length === 1 ? 'equipo' : 'equipos'}</small></div>
        <span class="workers">${totalWorkers} ${totalWorkers === 1 ? 'trabajador' : 'trabajadores'}</span></div>
        <div class="entry-teams">${teams.map((team, index) => `<div class="entry-team">
          <div class="entry-team-head"><strong>${esc(team.name || `Equipo ${index + 1}`)}</strong><span>${team.workers} ${team.workers === 1 ? 'trabajador' : 'trabajadores'}</span></div>
          <p>${esc(team.tasks)}</p>
          ${team.incidents?.trim() ? `<span class="tag incident">⚠ ${esc(team.incidents)}</span>` : ''}
        </div>`).join('')}</div>
        <div class="entry-documents">${documentButtons(entry.attachments)}</div>
        ${(entry.transports || []).map(t => `<div class="transport-summary"><strong>${t.type === 'return' ? '↩ Devolución' : '🚚 Entrega'}</strong><p>${esc(t.description)}</p>${documentButtons(t.attachments)}</div>`).join('')}
        <small class="audit">Registrado por ${esc(creatorName(entry))}</small>
      </div></div>
      <div class="card-actions"><button data-entry-edit="${entry.id}">Editar</button><button data-entry-duplicate="${entry.id}">Duplicar</button><button class="delete" data-entry-delete="${entry.id}">Eliminar</button></div>
    </article>`;
  }).join('');
}
function shiftDate(days) { const d = parseISO(selectedDate); d.setDate(d.getDate()+days); selectedDate = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; renderDiary(); }

function teamEditorTemplate(team, index, total) {
  return `<div class="team-card" data-team-id="${esc(team.id)}">
    <div class="team-head">
      <span class="team-badge">${team.work_kind==='administration'?'Administración':'Equipo '+(index+1)}</span>
      <input class="team-name" maxlength="60" value="${esc(team.name)}" aria-label="Nombre del equipo ${index + 1}" placeholder="Nombre del equipo">
      ${total > 1 ? `<button type="button" class="team-remove" data-team-remove="${index}" aria-label="Eliminar equipo ${index + 1}">×</button>` : ''}
    </div>
    <div class="field">
      <label>Trabajadores del equipo</label>
      <div class="worker-control">
        <button type="button" data-team-minus="${index}" aria-label="Quitar trabajador">−</button>
        <input class="team-workers" type="number" min="0" max="999" step="1" inputmode="numeric" value="${Number(team.workers || 0)}" required>
        <button type="button" data-team-plus="${index}" aria-label="Añadir trabajador">+</button>
      </div>
      <div class="quick-workers">${[1,2,3,4,5,6,8,10].map(n => `<button type="button" data-team-workers="${index}" data-value="${n}">${n}</button>`).join('')}</div>
    </div>
    ${typeof costTeamTemplate === 'function' ? costTeamTemplate(team) : ''}
    <div class="field"><label>${team.work_kind==='administration'?'Descripción del trabajo por administración':'Tareas de este equipo'} *</label><textarea class="team-tasks" required placeholder="Ej.: Montaje de cuadros eléctricos en planta 2.">${esc(team.tasks)}</textarea>${taskDictationControls()}</div>
    <div class="field"><label>Incidencias del equipo <span class="optional">(opcional)</span></label><textarea class="team-incidents" style="min-height:72px" placeholder="Retrasos, falta de material, seguridad…">${esc(team.incidents)}</textarea></div>
  </div>`;
}

function readTeamsFromForm() {
  return $$('.team-card').map((card, index) => ({
    ...(typeof readCostTeam === 'function' ? readCostTeam(card) : {}),
    id: card.dataset.teamId || uid('team'),
    name: card.querySelector('.team-name').value.trim() || `Equipo ${index + 1}`,
    workers: Number(card.querySelector('.team-workers').value || 0),
    tasks: card.querySelector('.team-tasks').value.trim(),
    incidents: card.querySelector('.team-incidents').value.trim()
  }));
}

function updateTeamTotals() {
  const teams = readTeamsFromForm();
  const workers = teams.reduce((sum, team) => sum + (Number.isFinite(team.workers) ? team.workers : 0), 0);
  $('#teamsTotalWorkers').textContent = workers;
  const base=teams.filter(t=>t.work_kind!=='administration').length, extras=teams.length-base;
  $('#teamsTotalCount').textContent = `${base} ${base===1?'equipo':'equipos'}${extras?' + '+extras+' administración':''}`;
}

function renderTeamEditors(teams) {
  stopTaskDictation(true);
  $('#teamsList').innerHTML = teams.map((team, index) => teamEditorTemplate(team, index, teams.length)).join('');
  $$('.team-card').forEach(card => { const count=[...card.querySelectorAll('.labor-count')].reduce((n,i)=>n+Number(i.value||0),0); if(count>0){card.querySelector('.team-workers').value=count;card.querySelector('.team-workers').readOnly=true;} });
  updateTeamTotals();
  if($('#teamCountInput'))$('#teamCountInput').value=readTeamsFromForm().filter(t=>t.work_kind!=='administration').length;
}

/* Documentación del industrial y movimientos de transporte. */
const FILE_TYPES = ['image/jpeg','image/png','image/webp','application/pdf'];
function documentButtons(files) {
  return (files || []).map(file => `<button type="button" class="doc-open" data-document="${esc(file.id)}">📎 ${esc(file.name)}</button>`).join('');
}
function entryDocuments(entry) {
  return [...(entry.attachments || []), ...(entry.transports || []).flatMap(t => t.attachments || [])];
}
async function openDocument(file) {
  try {
    let blob;
    if (CLOUD) {
      const {data,error} = await supabase.storage.from('work-documents').download(file.path);
      if (error) throw error;
      blob = data;
    } else {
      if (!/^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(file.data || '')) throw new Error('Documento no disponible');
      blob = await (await fetch(file.data)).blob();
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch(error) { toast(error.message || 'No se pudo abrir el documento', true); }
}
function setupDocumentsEditor(entry) {
  const attachments = structuredClone(entry.attachments || []);
  const transports = structuredClone(entry.transports || []);
  const pending = new Map();
  let reading = false;
  const host = $('#documentsEditor');
  function fileEditor(files, key) {
    return `<div class="document-list">${files.map(f => `<div class="document-row"><span>📎 ${esc(f.name)}</span><button type="button" data-remove-file="${esc(f.id)}" data-owner="${esc(key)}">Quitar</button></div>`).join('')}</div>
      <label class="file-picker">+ Adjuntar fotos o PDF<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" multiple data-files="${esc(key)}"></label>
      <label class="file-picker">📷 Hacer foto<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" data-files="${esc(key)}"></label>`;
  }
  function render() {
    host.innerHTML = `<section class="docs-section"><h3>Albaranes / partes de trabajo</h3><p class="optional">Varias fotos o PDF · máximo 10 MB por archivo. En demo: 1 MB por archivo y 2 MB en este parte. Las fotos deben ser JPG, PNG o WebP.</p>${fileEditor(attachments,'main')}</section>
      <section class="docs-section"><h3>Transporte de material</h3><p class="optional">Añade cada entrega o devolución, con descripción del material o albarán.</p>
      ${transports.map((t,i) => `<div class="transport-card" data-transport="${t.id}"><strong>Movimiento ${i+1}</strong><button type="button" data-remove-transport="${t.id}">Eliminar movimiento</button>
      <div class="field"><label>Tipo de movimiento<select data-transport-type="${t.id}"><option value="delivery" ${t.type==='delivery'?'selected':''}>Entrega en obra</option><option value="return" ${t.type==='return'?'selected':''}>Devolución de material</option></select></label></div>
      <div class="field"><label>Material y observaciones<textarea data-transport-description="${t.id}" maxlength="4000" placeholder="Ej.: Entrega de 30 sacos de cemento; devolución de 4 palets.">${esc(t.description)}</textarea></label></div>${fileEditor(t.attachments,t.id)}</div>`).join('')}
      <button type="button" class="add-team-btn" id="addTransport">+ Añadir entrega o devolución</button></section>`;
  }
  const owner = key => key === 'main' ? attachments : transports.find(t => t.id===key)?.attachments;
  host.addEventListener('input', e => {
    const t = transports.find(t => t.id === (e.target.dataset.transportType || e.target.dataset.transportDescription));
    if (t) { if(e.target.dataset.transportType) t.type=e.target.value; else t.description=e.target.value; }
  });
  host.addEventListener('click', e => {
    if(e.target.closest('#addTransport')) { if(transports.length>=20) return toast('Máximo 20 movimientos por parte',true); transports.push({id:uid('transport'),type:'delivery',description:'',attachments:[]}); render(); }
    const remove = e.target.closest('[data-remove-file]');
    if(remove) { const list=owner(remove.dataset.owner); const i=list.findIndex(f=>f.id===remove.dataset.removeFile); if(i>=0) list.splice(i,1); pending.delete(remove.dataset.removeFile); render(); }
    const movement=e.target.closest('[data-remove-transport]');
    if(movement) { const i=transports.findIndex(t=>t.id===movement.dataset.removeTransport); transports[i]?.attachments.forEach(f=>pending.delete(f.id)); transports.splice(i,1); render(); }
  });
  host.addEventListener('change', async e => {
    if(!e.target.matches('[data-files]')) return;
    if(reading) return;
    reading=true;
    try {
      const list=owner(e.target.dataset.files);
      for(const file of e.target.files) {
        if(!FILE_TYPES.includes(file.type)) throw new Error('Solo se admiten JPG, PNG, WebP y PDF. Convierte las fotos HEIC antes de adjuntarlas.');
        if(file.size>(CLOUD?10:1)*1024*1024) throw new Error(CLOUD?'Máximo 10 MB por archivo':'En demo, máximo 1 MB por archivo');
        if(list.length>=10) throw new Error('Máximo 10 archivos por apartado');
        const total=[...attachments,...transports.flatMap(t=>t.attachments)].reduce((n,f)=>n+(f.size||0),0);
        if(!CLOUD && total+file.size>2*1024*1024) throw new Error('Límite de demostración: 2 MB por parte');
        const meta={id:uid('doc'),name:file.name,type:file.type,size:file.size};
        if(CLOUD) pending.set(meta.id,file);
        else meta.data=await new Promise((resolve,reject)=>{ const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(new Error('No se pudo leer el archivo'));r.readAsDataURL(file); });
        list.push(meta);
      }
    } catch(error) { toast(error.message,true); }
    finally { reading=false;render(); }
  });
  render();
  return {
    validate() {
      if(reading) throw new Error('Espera a que termine de cargarse la foto');
      for(const t of transports) if(!t.description.trim() && !t.attachments.length) throw new Error('Cada transporte necesita una descripción del material o un albarán');
    },
    async save() {
      for(const meta of [...attachments,...transports.flatMap(t=>t.attachments)]) {
        const file=pending.get(meta.id);
        if(!file) continue;
        const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}[meta.type];
        const path=`${entry.project_id || currentProjectId}/${profile.id}/${crypto.randomUUID()}.${ext}`;
        const {error}=await supabase.storage.from('work-documents').upload(path,file,{contentType:meta.type,upsert:false});
        if(error) throw new Error(`No se pudo subir ${meta.name}: ${error.message}`);
        meta.path=path; pending.delete(meta.id);
      }
      return {attachments,transports};
    }
  };
}

async function openEntryForm(id = null, date = selectedDate, draft = null) {
  if (typeof loadCosts === 'function') await loadCosts();
  if (!currentProjectId) { toast('Primero debes seleccionar o crear una obra', true); return; }
  const existing = id ? entries.find(e => e.id === id) : null;
  const entry = existing || draft || {
    work_date:date,
    company_id:companies.find(c => c.project_id === currentProjectId)?.id || '',
    workers:1,
    tasks:'',
    incidents:'',
    teams:[{ id:uid('team'), name:'Equipo 1', workers:1, tasks:'', incidents:'' }]
  };
  const initialTeams = entryTeams(entry);
  const available = companies.filter(c => c.project_id === currentProjectId && c.active !== false);
  openModal(`${sheetHeader(existing ? 'Editar parte' : 'Nuevo parte', project()?.name || '')}
    <form class="form" id="entryForm">
      <div class="field"><label for="entryDate">Fecha</label><input type="date" id="entryDate" value="${esc(entry.work_date)}" required></div>
      <div class="field"><label for="entryCompany">Industrial o empresa</label><div class="select-row"><select id="entryCompany" required><option value="">Selecciona…</option>${available.map(c => `<option value="${c.id}" ${c.id === entry.company_id ? 'selected' : ''}>${esc(c.name)}${c.trade ? ` · ${esc(c.trade)}` : ''}</option>`).join('')}</select><button type="button" class="add-inline" id="quickCompany" aria-label="Añadir industrial">+</button></div>${available.length ? '' : '<small class="optional">Pulsa + para crear el primer industrial.</small>'}</div>
      <div class="teams-summary"><span><strong>Equipos del industrial</strong><small>Cada equipo puede hacer tareas distintas</small></span><span class="teams-total"><b id="teamsTotalWorkers">0</b> trabajadores · <span id="teamsTotalCount">1 equipo</span></span></div>
      <div class="team-count-control">
        <span>Número de equipos de trabajo</span>
        <div class="team-stepper">
          <button type="button" id="teamCountMinus" aria-label="Reducir número de equipos">−</button>
          <input type="number" id="teamCountInput" min="0" max="20" step="1" inputmode="numeric" value="${initialTeams.filter(t=>t.work_kind!=='administration').length}" aria-label="Número de equipos">
          <button type="button" id="teamCountPlus" aria-label="Aumentar número de equipos">+</button>
        </div>
      </div>
      <div id="teamsList" class="teams-list"></div>
      <button class="add-team-btn" type="button" id="addTeam">+ Añadir otro equipo de trabajo</button>
      <button class="add-team-btn administration-add" type="button" id="addAdministration">+ Añadir trabajo por administración</button>
      <div id="documentsEditor"></div>
      ${!existing ? '<label class="check-label"><input type="checkbox" id="addAnother"> Guardar y añadir otro parte del mismo día</label>' : ''}
      <button class="primary-btn" type="submit" id="saveEntry">${existing ? 'Guardar cambios' : 'Guardar parte'}</button>
    </form>`);

  renderTeamEditors(initialTeams);
  const documentsEditor = setupDocumentsEditor(entry);

  async function syncTeamCount(desired) {
    const all=readTeamsFromForm();const extras=all.filter(t=>t.work_kind==='administration');
    let teams = all.filter(t=>t.work_kind!=='administration');
    const count = Math.max(0, Math.min(20, Number(desired) || 0));
    if(count===0&&!extras.length){$('#teamCountInput').value=teams.length;return toast('Añade primero un trabajo por administración para dejar cero equipos de contrato',true);}
    if (count < teams.length) {
      const removedWithWork = teams.slice(count).some(team => team.tasks || team.incidents);
      if (removedWithWork) {
        const ok = await confirmDialog(
          'Reducir equipos',
          `Se quitarán ${teams.length - count} ${teams.length - count === 1 ? 'equipo' : 'equipos'} y se perderán sus tareas e incidencias. ¿Quieres continuar?`,
          'Quitar equipos'
        );
        if (!ok) { $('#teamCountInput').value = teams.length; return; }
      }
    }
    while (teams.length < count) {
      teams.push({ id:uid('team'), name:`Equipo ${teams.length + 1}`, workers:1, tasks:'', incidents:'' });
    }
    if (teams.length > count) teams = teams.slice(0, count);
    renderTeamEditors([...teams,...extras]);
    $('#teamCountInput').value = teams.length;
  }

  $('#teamCountMinus').onclick = () => syncTeamCount(Math.max(0, readTeamsFromForm().filter(t=>t.work_kind!=='administration').length - 1));
  $('#teamCountPlus').onclick = () => syncTeamCount(Math.min(20, readTeamsFromForm().filter(t=>t.work_kind!=='administration').length + 1));
  $('#teamCountInput').onchange = event => syncTeamCount(event.target.value);
  $('#teamCountInput').onblur = event => { event.target.value = readTeamsFromForm().filter(t=>t.work_kind!=='administration').length; };

  $('#addTeam').onclick = () => {
    const teams = readTeamsFromForm();
    if (teams.filter(t=>t.work_kind!=='administration').length >= 20) return toast('Máximo 20 equipos de contrato por parte', true);
    teams.push({ id:uid('team'), name:`Equipo ${teams.length + 1}`, workers:1, tasks:'', incidents:'' });
    renderTeamEditors(teams);
    $('#teamCountInput').value = teams.filter(t=>t.work_kind!=='administration').length;
    const cards = $$('.team-card');
    const last = cards[cards.length - 1];
    last?.querySelector('.team-tasks')?.focus();
    last?.scrollIntoView({ block:'nearest', behavior:'smooth' });
  };

  $('#addAdministration').onclick=()=>{
    if(!costAvailable)return toast('El jefe debe actualizar la base de datos antes de registrar administración',true);
    const teams=readTeamsFromForm();if(teams.filter(t=>t.work_kind==='administration').length>=20)return toast('Máximo 20 trabajos por administración',true);
    teams.push({id:uid('team'),name:'Administración '+(teams.filter(t=>t.work_kind==='administration').length+1),work_kind:'administration',mode:'hours',exception:'Trabajo extra por administración',workers:0,tasks:'',incidents:'',labor:[]});
    renderTeamEditors(teams);$$('.team-card').at(-1)?.scrollIntoView({block:'start',behavior:'smooth'});
  };

  $('#teamsList').addEventListener('click', event => {
    const remove = event.target.closest('[data-team-remove]');
    if (remove) {
      const teams = readTeamsFromForm();
      if(teams.length<=1)return toast('Debe quedar al menos un equipo o trabajo por administración',true);
      teams.splice(Number(remove.dataset.teamRemove), 1);
      renderTeamEditors(teams);
      $('#teamCountInput').value = teams.filter(t=>t.work_kind!=='administration').length;
      return;
    }
    const minus = event.target.closest('[data-team-minus]');
    const plus = event.target.closest('[data-team-plus]');
    const quick = event.target.closest('[data-team-workers]');
    const control = minus || plus || quick;
    if (!control) return;
    const card = control.closest('.team-card');
    const input = card.querySelector('.team-workers');
    if(input.readOnly)return toast('Modifica el número de personas en las categorías del equipo');
    if (quick) input.value = Number(quick.dataset.value);
    else input.value = Math[minus ? 'max' : 'min'](minus ? 0 : 999, Number(input.value || 0) + (minus ? -1 : 1));
    updateTeamTotals();
  });

  $('#teamsList').addEventListener('input', event => {
    if (event.target.classList.contains('team-workers')) updateTeamTotals();
  });

  $('#entryCompany').addEventListener('change', () => { if(typeof companyMode==='function' && costAvailable){const teams=readTeamsFromForm().map(t=>{if(t.work_kind!=='administration')t.mode=companyMode($('#entryCompany').value);if(t.labor)t.labor=t.labor.filter(l=>industrialCategories($('#entryCompany').value).some(c=>c.id===l.category_id));return t;});renderTeamEditors(teams);} });
  $('#quickCompany').onclick = () => openCompanyForm(null, true);
  $('#entryForm').onsubmit = async event => {
    event.preventDefault();
    const companyId = $('#entryCompany').value;
    if (!companyId) return toast('Selecciona o crea un industrial', true);
    const teams = readTeamsFromForm();
    if (!teams.length) return toast('Añade al menos un equipo de trabajo', true);
    for (let index = 0; index < teams.length; index++) {
      const team = teams[index];
      if (!Number.isInteger(team.workers) || team.workers < 0 || team.workers > 999) {
        return toast(`Revisa el número de trabajadores del ${team.name}`, true);
      }
      if (!team.tasks) return toast(`Describe las tareas del ${team.name}`, true);
    }
    const duplicate = entries.find(e => e.project_id === currentProjectId && e.work_date === $('#entryDate').value && e.company_id === companyId && e.id !== existing?.id);
    if (duplicate) { toast('Ese industrial ya tiene un parte en esta fecha. Edítalo para añadir o modificar equipos.', true); return; }
    const workers = teams.reduce((sum, team) => sum + team.workers, 0);
    const tasks = teams.map(team => `${team.name}: ${team.tasks}`).join('\n');
    const incidents = teams.filter(team => team.incidents).map(team => `${team.name}: ${team.incidents}`).join('\n');
    const payload = {
      project_id:currentProjectId,
      work_date:$('#entryDate').value,
      company_id:companyId,
      workers,
      tasks,
      incidents,
      teams,
      updated_at:new Date().toISOString(),
      updated_by:profile.id
    };
    try { documentsEditor.validate(); if (typeof validateCostTeams === 'function') validateCostTeams(teams,existing,$('#entryCompany').value); } catch(error) { return toast(error.message,true); }
    setBusy(true,'Guardando parte…');
    try {
      Object.assign(payload, await documentsEditor.save());
      if (CLOUD) {
        if (existing) {
          const { error } = await supabase.from('daily_entries').update(payload).eq('id',existing.id);
          if (error) throw error;
        } else {
          const { error } = await supabase.from('daily_entries').insert({ ...payload, created_by:profile.id });
          if (error) throw error;
        }
        await loadCloud();
      } else {
        if (existing) Object.assign(existing,payload);
        else entries.push({ id:uid('entry'), ...payload, created_by:profile.id, created_at:new Date().toISOString() });
        saveDemoDB();
      }
      selectedDate = payload.work_date;
      renderAll();
      const again = !existing && $('#addAnother').checked;
      if (again) { openEntryForm(null,selectedDate); toast('Parte guardado. Añade el siguiente.'); }
      else { closeModal(); toast(existing ? 'Parte actualizado' : 'Parte guardado'); }
    } catch (error) { toast(error.message || 'No se pudo guardar el parte', true); }
    finally { setBusy(false); }
  };
}

async function openCompanyForm(id = null, fromEntry = false) {
  if(typeof loadCosts==='function') await loadCosts();
  const existing = id ? company(id) : null;
  const data = existing || { name:'', trade:'', contact:'', phone:'', color:COLORS[companies.length % COLORS.length] };
  const nested = fromEntry || !$('#modal').classList.contains('hidden');
  openModal(`${sheetHeader(existing ? 'Editar industrial' : 'Nuevo industrial', project()?.name || '')}
    <form class="form" id="companyForm">
      <div class="field"><label for="companyName">Nombre de la empresa *</label><input id="companyName" required maxlength="100" value="${esc(data.name)}" placeholder="Ej. Instalaciones García S.L."></div>
      <div class="field"><label for="companyTrade">Oficio o especialidad</label><input id="companyTrade" maxlength="90" value="${esc(data.trade)}" placeholder="Electricidad, estructura, fontanería…"></div>
      <div class="two-col"><div class="field"><label for="companyContact">Responsable</label><input id="companyContact" value="${esc(data.contact)}"></div><div class="field"><label for="companyPhone">Teléfono</label><input id="companyPhone" type="tel" value="${esc(data.phone)}"></div></div>
      ${isAdmin()&&costAvailable?`<div class="field"><label for="companyContract">Modalidad del contrato *</label><select id="companyContract" required><option value="">Selecciona modalidad</option><option value="hours" ${companyMode(id)==='hours'?'selected':''}>Por horas</option><option value="closed" ${companyMode(id)==='closed'?'selected':''}>Presupuesto cerrado</option></select><small>Solo el jefe define el contrato. Los trabajos extra por administración se registran dentro del parte.</small></div>`:!isAdmin()?'<small class="optional">Puedes dar de alta la empresa. El jefe definirá su modalidad de contrato desde Gestión.</small>':'<small>Actualiza la base de datos para configurar contratos.</small>'}
      ${isAdmin()&&costAvailable?'<div id="companyRatesEditor"></div><div id="companyHoursExport"></div>':''}
      ${isAdmin()?'<div id="companyBudgetsEditor"></div>':''}
      <div class="field"><span class="field-label">Color</span><div class="quick-workers" id="colorPicker">${COLORS.map(color => `<button type="button" data-color="${color}" style="height:38px;background:${color};border:3px solid ${data.color === color ? '#8e153c' : 'white'};box-shadow:0 0 0 1px #ddd3d8"></button>`).join('')}</div><input type="hidden" id="companyColor" value="${esc(data.color)}"></div>
      <button class="primary-btn" type="submit">${existing ? 'Guardar cambios' : 'Guardar industrial'}</button>
    </form>`, nested);
  if(isAdmin())await setupCompanyBudgets(id);
  const companyPricingEditor=typeof setupCompanyRates==='function'?setupCompanyRates(id):null;
  if(isAdmin()&&costAvailable)setupCompanyHoursExport(id);
  $$('#colorPicker [data-color]').forEach(b => b.onclick = () => { $('#companyColor').value = b.dataset.color; $$('#colorPicker [data-color]').forEach(x => x.style.border = '3px solid white'); b.style.border = '3px solid #8e153c'; });
  $('#companyForm').onsubmit = async event => {
    event.preventDefault();
    const name = $('#companyName').value.trim();
    if (!name) return;
    if (companies.some(c => c.project_id === currentProjectId && c.name.toLowerCase() === name.toLowerCase() && c.id !== id)) return toast('Ya existe ese industrial en esta obra',true);
    const contractMode=$('#companyContract')?.value;
    let pricing={start:null,rates:[]};try{if(companyPricingEditor)pricing=companyPricingEditor.read();}catch(error){return toast(error.message,true);}
    const payload = { project_id:currentProjectId, name, trade:$('#companyTrade').value.trim(), contact:$('#companyContact').value.trim(), phone:$('#companyPhone').value.trim(), color:COLORS.includes($('#companyColor').value) ? $('#companyColor').value : COLORS[0], active:true, updated_at:new Date().toISOString() };
    setBusy(true,'Guardando industrial…');
    try {
      let newId = id;
      if (CLOUD) {
        if (existing) { const { error } = await supabase.from('companies').update(payload).eq('id',id); if (error) throw error; }
        else { const { data: inserted, error } = await supabase.from('companies').insert({ ...payload, created_by:profile.id }).select().single(); if (error) throw error; newId = inserted.id; }
        await loadCloud();
      } else {
        if (existing) Object.assign(existing,payload);
        else { newId = uid('company'); companies.push({ id:newId, ...payload, created_by:profile.id, created_at:new Date().toISOString() }); }
        saveDemoDB();
      }
      let contractError='';
      if(isAdmin()&&contractMode){try{await saveCompanyContractAndRates(newId,contractMode,pricing);}catch(error){contractError=error.message;}}
      renderAll();
      if (fromEntry) {
        closeModal(true);
        const select = $('#entryCompany');
        if (select) { const opt = document.createElement('option'); opt.value = newId; opt.textContent = name; select.appendChild(opt); select.value = newId; select.dispatchEvent(new Event('change')); }
      } else if (fromEntry) closeModal(true);
      else closeModal(nested);
      if (!fromEntry && nested && !$('#modal').classList.contains('hidden')) openCompanyManager();
      toast(contractError?'Industrial guardado, pero no se han guardado el contrato y las tarifas: '+contractError:(existing ? 'Industrial actualizado' : 'Industrial añadido'),Boolean(contractError));
    } catch (error) { toast(error.message || 'No se pudo guardar',true); }
    finally { setBusy(false); }
  };
}
/* ------------------------------- Historial ------------------------------- */
function renderHistory() {
  const month = $('#historyMonth')?.value || todayISO().slice(0,7);
  const query = ($('#historySearch')?.value || '').trim().toLowerCase();
  let list = entries.filter(e => e.project_id === currentProjectId && (!month || e.work_date.startsWith(month)));
  if (query) list = list.filter(e => [entryCompany(e),entryTrade(e),entryTasksText(e),entryIncidentsText(e),entryTeams(e).map(t => t.name).join(' ')].join(' ').toLowerCase().includes(query));
  list.sort((a,b) => b.work_date.localeCompare(a.work_date) || (b.created_at || '').localeCompare(a.created_at || ''));
  $('#historyCount').textContent = `${list.length} ${list.length === 1 ? 'parte' : 'partes'}`;
  if (!list.length) {
    $('#historyList').innerHTML = `<div class="empty"><div class="empty-icon">⌕</div><h3>No hay resultados</h3><p>${entries.some(e => e.project_id === currentProjectId) ? 'Prueba con otro mes o cambia la búsqueda.' : 'Los partes que registres en esta obra aparecerán aquí.'}</p></div>`;
    return;
  }
  $('#historyList').innerHTML = list.map(entry => {
    const d = parseISO(entry.work_date);
    const monthName = new Intl.DateTimeFormat('es-ES',{month:'short'}).format(d).replace('.','');
    return `<button class="history-card" data-open-date="${entry.work_date}">
      <span class="history-date"><b>${d.getDate()}</b><small>${esc(monthName)} ${String(d.getFullYear()).slice(2)}</small></span>
      <span class="history-info"><strong>${esc(entryCompany(entry))} · ${entryWorkers(entry)} ${entryWorkers(entry) === 1 ? 'trabajador' : 'trabajadores'} · ${entryTeams(entry).length} ${entryTeams(entry).length === 1 ? 'equipo' : 'equipos'}</strong><span>${esc(entryTasksText(entry))}</span></span>
      ${entryHasIncidents(entry) ? '<span title="Con incidencia">⚠️</span>' : ''}<span class="chevron">›</span>
    </button>`;
  }).join('');
}

/* --------------------------- Gestión de obras --------------------------- */
function getUsers() {
  return CLOUD ? users : getDemoDB().users;
}
function renderAdmin() {
  if (!isAdmin()) return;
  $('#adminProjectCount').textContent = `${projects.length} ${projects.length === 1 ? 'obra' : 'obras'}`;
  const users = getUsers();
  $('#adminUserCount').textContent = `${users.length} ${users.length === 1 ? 'usuario' : 'usuarios'}`;
  $('#adminProjectsList').innerHTML = projects.length ? projects.map(p => {
    const assigned = members.filter(m => m.project_id === p.id).length;
    const count = entries.filter(e => e.project_id === p.id).length;
    return `<button class="list-row" data-project-edit="${p.id}"><span class="setting-icon">▦</span><span class="grow"><strong>${esc(p.name)}</strong><small>${esc([p.code,p.location].filter(Boolean).join(' · ') || 'Sin código')} · ${assigned} ${assigned === 1 ? 'encargado' : 'encargados'} · ${count} partes</small></span><span class="arrow">›</span></button>`;
  }).join('') : '<div class="empty" style="border:0"><h3>Sin obras</h3><p>Crea una obra y asigna un encargado.</p></div>';
}
function openProjectsManager() {
  openModal(`${sheetHeader('Obras', 'Crea obras y asigna encargados')}<div class="form"><button class="primary-btn" id="newProject">+ Nueva obra</button><div class="settings-card">${projects.length ? projects.map(p => `<div class="list-row"><span class="setting-icon">▦</span><span class="grow"><strong>${esc(p.name)}</strong><small>${esc([p.code,p.location].filter(Boolean).join(' · ') || 'Sin datos adicionales')}</small></span><button class="row-button" data-project-edit="${p.id}" aria-label="Editar">✎</button></div>`).join('') : '<div class="empty" style="border:0"><p>Todavía no hay obras.</p></div>'}</div></div>`);
  $('#newProject').onclick = () => openProjectForm();
}
function openProjectForm(id = null) {
  const existing = id ? projects.find(p => p.id === id) : null;
  const p = existing || { name:'', code:'', location:'', active:true };
  const allUsers = getUsers().filter(u => u.active !== false);
  const assigned = members.filter(m => m.project_id === id).map(m => m.user_id);
  const nested = !$('#modal').classList.contains('hidden');
  openModal(`${sheetHeader(existing ? 'Editar obra' : 'Nueva obra', 'Asigna los encargados que podrán registrar partes')}
    <form class="form" id="projectForm">
      <div class="field"><label for="projectName">Nombre de la obra *</label><input id="projectName" required maxlength="110" value="${esc(p.name)}" placeholder="Ej. Rehabilitación Calle Mayor"></div>
      <div class="two-col"><div class="field"><label for="projectCode">Código</label><input id="projectCode" maxlength="40" value="${esc(p.code)}" placeholder="OB-024"></div><div class="field"><label for="projectLocation">Municipio</label><input id="projectLocation" maxlength="100" value="${esc(p.location)}" placeholder="Madrid"></div></div>
      <div class="field"><span class="field-label">Encargados asignados</span><div class="checkbox-list">${allUsers.filter(u => u.role === 'manager').map(u => `<label class="checkbox-card"><input type="checkbox" name="projectUsers" value="${u.id}" ${assigned.includes(u.id) ? 'checked' : ''}><span><strong>${esc(u.full_name || u.username)}</strong><small>@${esc(u.username)}</small></span></label>`).join('') || '<p class="optional">Primero crea usuarios con perfil de encargado.</p>'}</div></div>
      ${existing ? `<label class="check-label"><input type="checkbox" id="projectActive" ${p.active !== false ? 'checked' : ''}> Obra activa</label>` : ''}
      <button class="primary-btn" type="submit">${existing ? 'Guardar obra' : 'Crear obra'}</button>
      ${existing ? '<button class="secondary-btn danger-btn" type="button" id="deleteProject">Eliminar obra</button>' : ''}
    </form>`, nested);
  $('#projectForm').onsubmit = async event => {
    event.preventDefault();
    const payload = { name:$('#projectName').value.trim(), code:$('#projectCode').value.trim(), location:$('#projectLocation').value.trim(), active:existing ? $('#projectActive').checked : true, updated_at:new Date().toISOString() };
    if (!payload.name) return;
    const selectedUsers = $$('input[name="projectUsers"]:checked').map(i => i.value);
    setBusy(true,'Guardando obra…');
    try {
      let projectId = id;
      if (CLOUD) {
        if (existing) { const { error } = await supabase.from('projects').update(payload).eq('id',id); if (error) throw error; }
        else { const { data,error } = await supabase.from('projects').insert({ ...payload, created_by:profile.id }).select().single(); if (error) throw error; projectId = data.id; }
        const { error: delError } = await supabase.from('project_members').delete().eq('project_id',projectId);
        if (delError) throw delError;
        if (selectedUsers.length) { const { error } = await supabase.from('project_members').insert(selectedUsers.map(userId => ({ project_id:projectId, user_id:userId }))); if (error) throw error; }
        await loadCloud();
      } else {
        if (existing) Object.assign(existing,payload);
        else { projectId = uid('project'); projects.push({ id:projectId, ...payload, created_by:profile.id, created_at:new Date().toISOString() }); }
        members = members.filter(m => m.project_id !== projectId);
        selectedUsers.forEach(userId => members.push({ project_id:projectId, user_id:userId }));
        saveDemoDB();
      }
      currentProjectId = projectId; saveCurrentProject();
      closeModal(nested); closeModal(); renderAll(); switchView('diary'); toast(existing ? 'Obra actualizada' : 'Obra creada. Ya puedes añadir partes.');
      if (!$('#modal').classList.contains('hidden')) openProjectsManager();
    } catch (error) { toast(error.message || 'No se pudo guardar la obra',true); }
    finally { setBusy(false); }
  };
  if ($('#deleteProject')) $('#deleteProject').onclick = async () => {
    const ok = await confirmDialog('Eliminar obra', `Se eliminarán también sus industriales y partes. Esta acción no se puede deshacer.`, 'Eliminar obra');
    if (!ok) return;
    setBusy(true,'Eliminando obra…');
    try {
      if (CLOUD) { const { error } = await supabase.from('projects').delete().eq('id',id); if (error) throw error; await loadCloud(); }
      else { projects = projects.filter(p => p.id !== id); companies = companies.filter(c => c.project_id !== id); entries = entries.filter(e => e.project_id !== id); members = members.filter(m => m.project_id !== id); saveDemoDB(); }
      if (currentProjectId === id) currentProjectId = projects[0]?.id || '';
      saveCurrentProject(); closeModal(true); closeModal(); renderAll(); toast('Obra eliminada');
    } catch (error) { toast(error.message || 'No se pudo eliminar',true); }
    finally { setBusy(false); }
  };
}

/* -------------------------- Gestión de usuarios -------------------------- */
function openUsersManager() {
  const users = getUsers();
  openModal(`${sheetHeader('Usuarios', 'Accesos y obras asignadas')}<div class="form"><button class="primary-btn" id="newUser">+ Crear usuario</button><div class="settings-card">${users.length ? users.map(u => {
    const assigned = members.filter(m => m.user_id === u.id).map(m => projects.find(p => p.id === m.project_id)?.name).filter(Boolean);
    return `<div class="list-row ${u.active === false ? 'inactive' : ''}"><span class="profile-avatar" style="width:38px;height:38px;font-size:14px">${esc((u.full_name || u.username).charAt(0).toUpperCase())}</span><span class="grow"><strong>${esc(u.full_name || u.username)}</strong><small>@${esc(u.username)}</small><span class="role-badge ${u.role === 'admin' ? 'admin' : ''}">${u.role === 'admin' ? 'Jefe de obra' : 'Encargado'}</span>${u.active === false ? '<span class="role-badge">Desactivado</span>' : ''}<small>${u.role === 'admin' ? 'Acceso a todas las obras' : esc(assigned.join(', ') || 'Sin obras asignadas')}</small></span><button class="row-button" data-user-edit="${u.id}" aria-label="Editar">✎</button></div>`;
  }).join('') : '<div class="empty" style="border:0"><p>No hay usuarios.</p></div>'}</div><p class="optional" style="line-height:1.5">Los jefes de obra administran todas las obras. Los encargados solo pueden trabajar en las obras que les asignes.</p></div>`);
  $('#newUser').onclick = () => openUserForm();
}
function openUserForm(id = null) {
  const existing = id ? getUsers().find(u => u.id === id) : null;
  const user = existing || { full_name:'', username:'', role:'manager', active:true };
  const assigned = members.filter(m => m.user_id === id).map(m => m.project_id);
  const nested = !$('#modal').classList.contains('hidden');
  openModal(`${sheetHeader(existing ? 'Editar usuario' : 'Nuevo usuario', existing ? '@' + user.username : 'Se creará un acceso con usuario y contraseña')}
    <form class="form" id="userForm">
      <div class="field"><label for="userFullName">Nombre y apellidos *</label><input id="userFullName" required maxlength="100" value="${esc(user.full_name)}" placeholder="Nombre del usuario"></div>
      <div class="field"><label for="userUsername">Nombre de usuario *</label><input id="userUsername" type="text" required value="${esc(user.username)}" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="p. ej. laura.gomez"></div>
      <div class="field"><label for="userRole">Perfil</label><select id="userRole"><option value="manager" ${user.role === 'manager' ? 'selected' : ''}>Encargado</option><option value="admin" ${user.role === 'admin' ? 'selected' : ''}>Jefe de obra (administrador)</option></select></div>
      ${!existing ? `<div class="field"><label for="userPassword">Contraseña inicial *</label><input id="userPassword" type="text" required minlength="8" autocomplete="new-password" placeholder="Mínimo 8 caracteres"><small class="optional">Comunícasela al usuario para su primer acceso.</small></div>` : ''}
      <div class="field" id="userProjectsField"><span class="field-label">Obras asignadas</span><div class="checkbox-list">${projects.map(p => `<label class="checkbox-card"><input type="checkbox" name="userProjects" value="${p.id}" ${assigned.includes(p.id) ? 'checked' : ''}><span>${esc(p.name)}${p.code ? ` · ${esc(p.code)}` : ''}</span></label>`).join('') || '<p class="optional">No hay obras creadas.</p>'}</div></div>
      ${existing ? `<label class="check-label"><input type="checkbox" id="userActive" ${user.active !== false ? 'checked' : ''}> Usuario activo</label>` : ''}
      <button class="primary-btn" type="submit">${existing ? 'Guardar usuario' : 'Crear usuario'}</button>
      ${existing ? '<button class="secondary-btn" type="button" id="resetUserPassword">Restablecer contraseña</button><button class="secondary-btn danger-btn" type="button" id="deleteUser">Eliminar usuario</button>' : ''}
    </form>`, nested);
  const updateProjectVisibility = () => $('#userProjectsField').classList.toggle('hidden', $('#userRole').value === 'admin');
  $('#userRole').onchange = updateProjectVisibility; updateProjectVisibility();
  $('#userForm').onsubmit = async event => {
    event.preventDefault();
    const payload = { fullName:$('#userFullName').value.trim(), username:$('#userUsername').value.trim().toLowerCase().replace(/^@+/, ''), role:$('#userRole').value, active:existing ? $('#userActive').checked : true };
    const selectedProjects = $$('input[name="userProjects"]:checked').map(i => i.value);
    if (!payload.fullName || !payload.username) return;
    if (!/^[a-z0-9._-]{3,32}$/.test(payload.username)) return toast('El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo', true);
    if (existing && id === profile.id && (payload.role !== 'admin' || !payload.active)) {
      return toast('No puedes quitarte tu propio acceso de jefe de obra', true);
    }
    setBusy(true, existing ? 'Actualizando usuario…' : 'Creando usuario…');
    try {
      if (CLOUD) {
        const body = existing
          ? { action:'update', userId:id, ...payload, projectIds:payload.role === 'manager' ? selectedProjects : [] }
          : { action:'create', ...payload, password:$('#userPassword').value, projectIds:payload.role === 'manager' ? selectedProjects : [] };
        await invokeAdminUsers(body);
        await loadCloud();
      } else {
        const db = getDemoDB();
        if (db.users.some(u => (u.username || '').toLowerCase() === payload.username && u.id !== id)) throw new Error('Ya existe un usuario con ese nombre de usuario');
        let userId = id;
        if (existing) {
          const storedUser = db.users.find(u => u.id === id);
          if (!storedUser) throw new Error('No se encontró el usuario que quieres editar');
          Object.assign(storedUser, { full_name:payload.fullName, username:payload.username, role:payload.role, active:payload.active });
        } else { userId = uid('user'); db.users.push({ id:userId, full_name:payload.fullName, username:payload.username, role:payload.role, active:true }); }
        db.members = db.members.filter(m => m.user_id !== userId);
        if (payload.role === 'manager') selectedProjects.forEach(projectId => db.members.push({ project_id:projectId, user_id:userId }));
        localStorage.setItem('obra-demo-db-v2',JSON.stringify(db));
        projects = db.projects; members = db.members; companies = db.companies; entries = db.entries;
      }
      closeModal(nested); renderAll(); toast(existing ? 'Usuario actualizado' : 'Usuario creado'); openUsersManager();
    } catch (error) { toast(error.message || 'No se pudo guardar el usuario',true); }
    finally { setBusy(false); }
  };
  if ($('#resetUserPassword')) $('#resetUserPassword').onclick = () => openResetPassword(id,user.username);
  if ($('#deleteUser')) $('#deleteUser').onclick = async () => {
    if (id === profile.id) return toast('No puedes eliminar tu propio usuario',true);
    const ok = await confirmDialog('Eliminar usuario', `Se eliminará el acceso de ${user.full_name || user.username}. Los partes que registró se conservarán.`, 'Eliminar usuario');
    if (!ok) return;
    setBusy(true,'Eliminando usuario…');
    try {
      if (CLOUD) {
        await invokeAdminUsers({ action:'delete', userId:id });
        await loadCloud();
      } else {
        const db = getDemoDB(); db.users = db.users.filter(u => u.id !== id); db.members = db.members.filter(m => m.user_id !== id); localStorage.setItem('obra-demo-db-v2',JSON.stringify(db)); members = db.members;
      }
      closeModal(true); closeModal(); renderAll(); toast('Usuario eliminado'); openUsersManager();
    } catch (error) { toast(error.message || 'No se pudo eliminar',true); }
    finally { setBusy(false); }
  };
}
function openResetPassword(userId,username) {
  openModal(`${sheetHeader('Restablecer contraseña', '@' + username)}<form class="form" id="resetForm"><div class="field"><label for="newPassword">Nueva contraseña *</label><input id="newPassword" type="text" required minlength="8" autocomplete="new-password" placeholder="Mínimo 8 caracteres"></div><button class="primary-btn" type="submit">Guardar nueva contraseña</button><p class="optional">En modo demostración no hay contraseñas reales.</p></form>`, true);
  $('#resetForm').onsubmit = async event => {
    event.preventDefault();
    if (!CLOUD) { closeModal(true); toast('Contraseña simulada en modo demostración'); return; }
    setBusy(true,'Actualizando contraseña…');
    try {
      await invokeAdminUsers({ action:'reset_password', userId, password:$('#newPassword').value });
      closeModal(true); toast('Contraseña actualizada');
    } catch (error) { toast(error.message || 'No se pudo cambiar la contraseña',true); }
    finally { setBusy(false); }
  };
}

/* ------------------------- Industriales y ajustes ------------------------- */
async function openCompanyManager() {
  if(typeof loadCosts==='function')await loadCosts();
  const list = companies.filter(c => c.project_id === currentProjectId).sort((a,b) => a.name.localeCompare(b.name,'es'));
  openModal(`${sheetHeader('Industriales', project()?.name || '')}<div class="form"><button class="primary-btn" id="newCompany">+ Añadir industrial</button><div class="settings-card">${list.length ? list.map(c => `<div class="list-row"><span class="setting-icon" style="background:${esc(safeColor(c.color))};color:white">${esc(c.name.charAt(0).toUpperCase())}</span><span class="grow"><strong>${esc(c.name)}</strong><small>${esc([c.trade,c.contact,c.phone].filter(Boolean).join(' · ') || 'Sin datos adicionales')} · ${entries.filter(e => e.company_id === c.id).length} partes${costAvailable?' · '+(companyMode(c.id)==='hours'?'Por horas':companyMode(c.id)==='closed'?'Presupuesto cerrado':'Contrato pendiente del jefe'):''}</small></span><button class="row-button" data-company-edit="${c.id}">✎</button>${isAdmin() ? `<button class="row-button danger" data-company-delete="${c.id}">×</button>` : ''}</div>`).join('') : '<div class="empty" style="border:0"><p>Añade los industriales que trabajan en esta obra.</p></div>'}</div></div>`);
  $('#newCompany').onclick = () => openCompanyForm();
}
function renderSettings() {
  $('#settingsName').textContent = profile?.full_name || 'Usuario';
  $('#settingsUsername').textContent = profile?.username ? '@' + profile.username : '';
  $('#settingsRole').textContent = `${isAdmin() ? 'Jefe de obra · Administrador' : 'Encargado'} · Urcotex Inmobiliaria`;
  $('#settingsAvatar').textContent = (profile?.full_name || profile?.username || '?').charAt(0).toUpperCase();
  $('#companyCountLabel').textContent = `${companies.filter(c => c.project_id === currentProjectId).length} en ${project()?.name || 'la obra actual'}`;
  $('#modeLabel').textContent = CLOUD ? 'Datos sincronizados con Supabase' : 'Modo demostración local';
  if ($('#resetDemo')) $('#resetDemo').classList.toggle('hidden', CLOUD);
  $('#privacyNote').textContent = CLOUD ? 'Los datos se guardan en la base de datos compartida. Los permisos se aplican por perfil y obra.' : 'Demostración: los datos se guardan únicamente en este navegador. Conecta Supabase para activar usuarios y sincronización real.';
}
function openInstallHelp() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  openModal(`${sheetHeader('Instalar la aplicación', 'Trabaja a pantalla completa')}<div class="form"><div class="settings-card"><div class="list-row"><span class="setting-icon">1</span><span class="grow"><strong>${ios ? 'Abre esta página en Safari' : 'Abre el menú del navegador'}</strong><small>${ios ? 'Pulsa Compartir' : 'Busca Instalar aplicación o Añadir a inicio'}</small></span></div><div class="list-row"><span class="setting-icon">2</span><span class="grow"><strong>Añadir a pantalla de inicio</strong><small>Confirma para crear el acceso</small></span></div><div class="list-row"><span class="setting-icon">3</span><span class="grow"><strong>Abre Diario Obra</strong><small>La interfaz se abrirá como una app</small></span></div></div><p class="optional" style="line-height:1.55">La interfaz puede abrirse sin cobertura una vez instalada. Para consultar datos actualizados o guardar partes necesitas conexión a internet.</p>${deferredInstall ? '<button class="primary-btn" id="installNow">Instalar ahora</button>' : ''}</div>`);
  if ($('#installNow')) $('#installNow').onclick = async () => { deferredInstall.prompt(); await deferredInstall.userChoice; deferredInstall = null; closeModal(); };
}
function openPasswordForm() {
  if (!CLOUD) return toast('En demostración no hay contraseñas; con Supabase se activa esta función');
  openModal(`${sheetHeader('Cambiar contraseña', '@' + profile.username)}<form class="form" id="passwordForm"><div class="field"><label for="currentPassword">Contraseña actual *</label><input id="currentPassword" type="password" required autocomplete="current-password"></div><div class="field"><label for="ownPassword">Nueva contraseña *</label><input id="ownPassword" type="password" required minlength="8" autocomplete="new-password"></div><div class="field"><label for="ownPassword2">Repite la contraseña *</label><input id="ownPassword2" type="password" required minlength="8" autocomplete="new-password"></div><button class="primary-btn" type="submit">Actualizar contraseña</button></form>`);
  $('#passwordForm').onsubmit = async event => {
    event.preventDefault();
    if ($('#ownPassword').value !== $('#ownPassword2').value) return toast('Las contraseñas no coinciden',true);
    setBusy(true,'Actualizando contraseña…');
    try {
      await clerk.user.updatePassword({
        currentPassword: $('#currentPassword').value,
        newPassword: $('#ownPassword').value,
        signOutOfOtherSessions: true
      });
      closeModal();
      toast('Contraseña actualizada');
    } catch (error) {
      const message = error?.errors?.[0]?.longMessage || error?.errors?.[0]?.message || error.message;
      toast(message || 'No se pudo actualizar', true);
    }
    finally { setBusy(false); }
  };
}

/* ------------------------------ Excel ------------------------------ */
async function openExportDialog() {
  if (typeof loadCosts === 'function') await loadCosts();
  const end = selectedDate || todayISO();
  const d = parseISO(end); d.setDate(1);
  const start = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`;
  openModal(`${sheetHeader('Exportar diario a Excel', 'Elige el periodo que quieres descargar')}<form class="form" id="exportForm">
    <div class="field"><label for="exportProject">Obra</label><select id="exportProject">${isAdmin() ? '<option value="all">Todas mis obras</option>' : ''}${projects.map(p => `<option value="${p.id}" ${p.id === currentProjectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="two-col"><div class="field"><label for="exportStart">Desde</label><input type="date" id="exportStart" required value="${start}"></div><div class="field"><label for="exportEnd">Hasta</label><input type="date" id="exportEnd" required value="${end}"></div></div>
    <div class="export-summary" id="exportSummary"></div>
    <button class="primary-btn" type="submit" style="background:#8e153c">Descargar Excel</button>
    <small class="optional">El archivo incluye detalle de partes, resumen diario y totales por industrial.</small>
  </form>`);
  const update = () => {
    const projectId = $('#exportProject').value;
    const from = $('#exportStart').value, to = $('#exportEnd').value;
    const count = entries.filter(e => (projectId === 'all' || e.project_id === projectId) && e.work_date >= from && e.work_date <= to).length;
    $('#exportSummary').innerHTML = `<strong>${count} ${count === 1 ? 'parte encontrado' : 'partes encontrados'}</strong><br>${from && to ? `${esc(prettyDate(from,{day:'numeric',month:'short',year:'numeric'}))} – ${esc(prettyDate(to,{day:'numeric',month:'short',year:'numeric'}))}` : 'Selecciona un periodo válido'}`;
  };
  $('#exportProject').onchange = update; $('#exportStart').onchange = update; $('#exportEnd').onchange = update; update();
  $('#exportForm').onsubmit = event => { event.preventDefault(); exportExcel($('#exportProject').value,$('#exportStart').value,$('#exportEnd').value); };
}
function exportExcel(projectId,from,to) {
  if (!from || !to || from > to) return toast('Revisa el rango de fechas',true);
  const list = entries.filter(e => (projectId === 'all' || e.project_id === projectId) && e.work_date >= from && e.work_date <= to)
    .sort((a,b) => a.work_date.localeCompare(b.work_date) || entryCompany(a).localeCompare(entryCompany(b),'es'));
  if (!list.length) return toast('No hay partes en ese periodo',true);
  const rows = [];
  list.forEach(e => {
    const p = projects.find(x => x.id === e.project_id);
    entryTeams(e).forEach((team, index) => {
      rows.push({
        Fecha:e.work_date,
        Obra:p?.name || '',
        Código:p?.code || '',
        Industrial:entryCompany(e),
        Especialidad:entryTrade(e),
        Equipo:team.name || `Equipo ${index + 1}`,
        'Trabajadores del equipo':team.workers,
        'Trabajadores total empresa':entryWorkers(e),
        'Tareas realizadas':team.tasks || '',
        Incidencias:team.incidents || '',
        'Código imputación':typeof costLabel === 'function' ? costLabel(team.code_id) : '',
        Modalidad:team.mode || 'Histórico sin modalidad',
        'Categorías y horas':(team.labor || []).map(l=>`${typeof costLabel === 'function' ? costLabel(l.category_id,e.company_id) : l.category_id}: ${l.count} personas${team.mode==='hours'?` × ${l.hours} h`:''}`).join('; '),
        'Registrado por':creatorName(e),
        'Fecha de registro':e.created_at ? new Date(e.created_at).toLocaleString('es-ES') : ''
      });
    });
  });
  const transportRows = list.flatMap(e => (e.transports || []).map(t => ({
    Fecha:e.work_date, Obra:projects.find(p=>p.id===e.project_id)?.name || '',
    Industrial:entryCompany(e), Movimiento:t.type==='return'?'Devolución':'Entrega',
    Material:t.description || '', Documentos:(t.attachments || []).map(f=>f.name).join('; ')
  })));
  const documentRows = list.flatMap(e => entryDocuments(e).map(f => ({
    Fecha:e.work_date, Obra:projects.find(p=>p.id===e.project_id)?.name || '',
    Industrial:entryCompany(e), Archivo:f.name,
    Apartado:(e.attachments || []).some(a=>a.id===f.id)?'Parte de trabajo':'Transporte',
    'Consulta':'Disponible en la app con acceso autorizado'
  })));
  const dailyMap = new Map();
  list.forEach(e => {
    const key = `${e.project_id}|${e.work_date}`;
    if (!dailyMap.has(key)) dailyMap.set(key,{ Fecha:e.work_date, Obra:projects.find(p => p.id === e.project_id)?.name || '', companies:new Set(), Trabajadores:0, Partes:0, Incidencias:0 });
    const row = dailyMap.get(key); row.companies.add(e.company_id); row.Trabajadores += entryWorkers(e); row.Partes++; if (entryHasIncidents(e)) row.Incidencias++;
  });
  const daily = [...dailyMap.values()].sort((a,b) => a.Fecha.localeCompare(b.Fecha)).map(r => ({ Fecha:r.Fecha, Obra:r.Obra, Industriales:r.companies.size, Trabajadores:r.Trabajadores, Partes:r.Partes, Incidencias:r.Incidencias }));
  const companyMap = new Map();
  list.forEach(e => {
    const key = `${e.project_id}|${e.company_id}`;
    if (!companyMap.has(key)) companyMap.set(key,{ Obra:projects.find(p => p.id === e.project_id)?.name || '', Industrial:entryCompany(e), Especialidad:entryTrade(e), days:new Set(), Partes:0, 'Suma de trabajadores por día':0, Incidencias:0 });
    const row = companyMap.get(key); row.days.add(e.work_date); row.Partes++; row['Suma de trabajadores por día'] += entryWorkers(e); if (entryHasIncidents(e)) row.Incidencias++;
  });
  const byCompany = [...companyMap.values()].map(r => ({ Obra:r.Obra, Industrial:r.Industrial, Especialidad:r.Especialidad, 'Días registrados':r.days.size, Partes:r.Partes, 'Suma de trabajadores por día':r['Suma de trabajadores por día'], Incidencias:r.Incidencias }));
  const wb = XLSX.utils.book_new();
  const addSheet = (name,data,widths) => {
    const ws = XLSX.utils.json_to_sheet(data);
    ws['!cols'] = widths.map(wch => ({ wch }));
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let col = range.s.c; col <= range.e.c; col++) {
      const address = XLSX.utils.encode_cell({ r: 0, c: col });
      if (ws[address]) ws[address].s = {
        font: { bold: true, color: { rgb: BRAND.white } },
        fill: { fgColor: { rgb: BRAND.burgundy } },
        alignment: { vertical: 'center', wrapText: true }
      };
    }
    ws['!autofilter'] = { ref: ws['!ref'] };
    XLSX.utils.book_append_sheet(wb,ws,name);
  };
  addSheet('Partes',rows,[12,28,12,28,20,18,16,18,65,48,22,20]);
  addSheet('Resumen diario',daily,[12,30,13,14,10,12]);
  addSheet('Por industrial',byCompany,[28,28,20,16,10,25,12]);
  addSheet('Transporte',transportRows.length?transportRows:[{Información:'Sin movimientos en este periodo'}],[12,30,28,16,70,50]);
  addSheet('Documentos',documentRows.length?documentRows:[{Información:'Sin documentos en este periodo'}],[12,30,28,45,22,50]);
  const selectedName = projectId === 'all' ? 'Todas_las_obras' : (projects.find(p => p.id === projectId)?.name || 'Obra');
  const filename = `Diario_${selectedName}_${from}_a_${to}`.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9_-]+/g,'_').slice(0,130) + '.xlsx';
  try { XLSX.writeFile(wb,filename); closeModal(); toast('Excel descargado'); }
  catch (error) { toast('No se pudo generar el Excel en este dispositivo', true); }
}

/* ------------------------------ Eventos ------------------------------ */
$('#authForm').onsubmit = async event => {
  event.preventDefault();
  const username = $('#authUsername').value.trim().toLowerCase();
  const password = $('#authPassword').value;
  if (!username) return toast('Escribe tu nombre de usuario', true);
  if (CLOUD) {
    if (!clerkInitialized) return toast('El acceso seguro todavía se está cargando', true);
    if (!password) return toast('Escribe tu contraseña', true);
    setBusy(true, 'Comprobando acceso…');
    try {
      const signInAttempt = await clerk.client.signIn.create({ strategy: 'password', identifier: username, password });
      if (signInAttempt.status === 'complete') {
        await clerk.setActive({ session: signInAttempt.createdSessionId });
        await enterCloudApp();
      } else {
        toast('No se pudo completar el acceso. Habla con el jefe de obra.', true);
      }
    } catch (error) {
      const message = error?.errors?.[0]?.longMessage || error?.errors?.[0]?.message || error.message;
      toast(message || 'Usuario o contraseña incorrectos', true);
    } finally { setBusy(false); }
    return;
  }
  const user = getDemoDB().users.find(u => (u.username || '').toLowerCase() === username);
  if (!user) return toast('Usuario no encontrado en la demo. Usa los botones de acceso rápido.', true);
  if (startDemoUser(user)) showApp();
};
$$('.nav-btn').forEach(b => b.onclick = () => switchView(b.dataset.view));
$('#userAvatar').onclick = () => switchView('settings');
$('#addEntry').onclick = () => openEntryForm();
$('#previousDay').onclick = () => shiftDate(-1);
$('#nextDay').onclick = () => shiftDate(1);
$('#datePicker').onchange = e => { if (e.target.value) { selectedDate = e.target.value; renderDiary(); } };
$('#projectSwitcher').onchange = e => { currentProjectId = e.target.value; saveCurrentProject(); renderAll(); if(currentView==='costs') renderCosts(); toast(`Obra: ${project()?.name || ''}`); };
$('#historyMonth').onchange = renderHistory;
$('#historySearch').oninput = renderHistory;
$('#exportExcel').onclick = openExportDialog;
$('#exportExcelSettings').onclick = openExportDialog;
$('#manageProjects').onclick = openProjectsManager;
$('#manageUsers').onclick = openUsersManager;
$('#manageCompanies').onclick = openCompanyManager;
$('#manageContractCompanies').onclick=()=>{if(isAdmin())openCompanyManager();};
$('#manageCostCatalog').onclick=()=>costGuard(async()=>{if(!isAdmin())return;if(!await loadCosts())throw new Error('Actualiza primero la base de datos');openCostCatalog();});
$('#installHelp').onclick = openInstallHelp;
$('#changePassword').onclick = openPasswordForm;
$('#signOut').onclick = signOut;
if ($('#resetDemo')) $('#resetDemo').onclick = async () => {
  const ok = await confirmDialog('Reiniciar demostración', 'Se borrarán las obras, usuarios y partes de prueba de este navegador y se restaurarán los datos iniciales.', 'Reiniciar');
  if (ok) resetDemoData();
};

$('#entriesList').addEventListener('click', async event => {
  const doc = event.target.closest('[data-document]');
  if(doc) { const file = entries.flatMap(entryDocuments).find(f => f.id === doc.dataset.document); if(file) await openDocument(file); return; }
  const add = event.target.closest('[data-add-entry]'); if (add) return openEntryForm();
  const edit = event.target.closest('[data-entry-edit]'); if (edit) return openEntryForm(edit.dataset.entryEdit);
  const duplicate = event.target.closest('[data-entry-duplicate]');
  if (duplicate) { const original = entries.find(e => e.id === duplicate.dataset.entryDuplicate); if (original) openEntryForm(null,original.work_date,{ ...original, id:null, attachments:[], transports:[] }); return; }
  const del = event.target.closest('[data-entry-delete]');
  if (del) {
    const entry = entries.find(e => e.id === del.dataset.entryDelete); if (!entry) return;
    const ok = await confirmDialog('Eliminar parte',`Se eliminará el parte de ${entryCompany(entry)} del ${prettyDate(entry.work_date,{day:'numeric',month:'long'})}.`);
    if (!ok) return;
    setBusy(true,'Eliminando parte…');
    try {
      if (CLOUD) { const { data, error } = await supabase.from('daily_entries').delete().eq('id',entry.id).select('id'); if (error) throw error; if (!data?.length) throw new Error('No tienes permiso para eliminar este parte'); await loadCloud(); }
      else { entries = entries.filter(e => e.id !== entry.id); saveDemoDB(); }
      renderAll(); toast('Parte eliminado');
    } catch (error) { toast(error.message || 'No se pudo eliminar',true); }
    finally { setBusy(false); }
  }
});
$('#historyList').addEventListener('click', event => {
  const card = event.target.closest('[data-open-date]'); if (!card) return;
  selectedDate = card.dataset.openDate; switchView('diary'); renderDiary();
});
document.addEventListener('click', async event => {
  if (event.target.closest('[data-demo]')) {
    const role = event.target.closest('[data-demo]').dataset.demo;
    if (loadDemo(role)) showApp();
  }
  const close = event.target.closest('[data-close]');
  if (close) { const sub = $('#submodal'); closeModal(!sub.classList.contains('hidden') && sub.contains(close)); }
  const pe = event.target.closest('[data-project-edit]'); if (pe) openProjectForm(pe.dataset.projectEdit);
  const ue = event.target.closest('[data-user-edit]'); if (ue) openUserForm(ue.dataset.userEdit);
  const ce = event.target.closest('[data-company-edit]'); if (ce) openCompanyForm(ce.dataset.companyEdit);
  const cd = event.target.closest('[data-company-delete]');
  if (cd) {
    const c = company(cd.dataset.companyDelete); if (!c) return;
    const count = entries.filter(e => e.company_id === c.id).length;
    if (count) return toast('No se puede eliminar: tiene partes. Puedes conservar el histórico.',true);
    const ok = await confirmDialog('Eliminar industrial',`Se eliminará ${c.name}.`); if (!ok) return;
    try {
      if (CLOUD) { const { error } = await supabase.from('companies').delete().eq('id',c.id); if (error) throw error; await loadCloud(); }
      else { companies = companies.filter(x => x.id !== c.id); saveDemoDB(); }
      closeModal(); renderAll(); toast('Industrial eliminado'); openCompanyManager();
    } catch (error) { toast(error.message || 'No se pudo eliminar',true); }
  }
});
[$('#modal'),$('#submodal')].forEach((modal,index) => modal.addEventListener('mousedown', event => { if (event.target === modal) closeModal(index === 1); }));
document.addEventListener('keydown', event => { if (event.key !== 'Escape') return; if (!$('#submodal').classList.contains('hidden')) closeModal(true); else if (!$('#modal').classList.contains('hidden')) closeModal(); });
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferredInstall = event; });
window.addEventListener('appinstalled', () => { deferredInstall = null; toast('Aplicación instalada'); });

/* ------------------------------ Inicio ------------------------------ */
function fixDemoSave() {
  // En modo demo, el jefe guarda la vista completa; el encargado conserva las obras ajenas.
  saveDemoDB = function() {
    if (CLOUD) return;
    const old = getDemoDB();
    let db;
    if (isAdmin()) db = { ...old, projects, companies, entries, members };
    else {
      const allowed = old.members.filter(m => m.user_id === profile.id).map(m => m.project_id);
      db = { ...old,
        companies:[...old.companies.filter(c => !allowed.includes(c.project_id)),...companies],
        entries:[...old.entries.filter(e => !allowed.includes(e.project_id)),...entries]
      };
    }
    localStorage.setItem('obra-demo-db-v2',JSON.stringify(db));
  };
}
let cloudLoading = false;
let clerkListenerAttached = false;
function attachClerkSessionListener() {
  if (clerkListenerAttached) return;
  clerkListenerAttached = true;
  clerk.addListener(({ session: activeSession }) => {
    if (activeSession && !profile) enterCloudApp();
    if (!activeSession && profile) {
      profile = null;
      session = null;
      projects = []; members = []; companies = []; entries = [];
      showAuth();
    }
  }, { skipInitialEmit: true });
}
async function enterCloudApp(showError = true) {
  if (!CLOUD || cloudLoading || profile) return;
  cloudLoading = true;
  setBusy(true, 'Cargando tus obras…');
  try {
    await loadCloud();
    showApp();
  } catch (error) {
    console.warn(error);
    profile = null;
    session = null;
    if (showError) toast(error.message || 'No se pudo cargar tu espacio de obra', true);
    showAuth();
  } finally {
    cloudLoading = false;
    setBusy(false);
  }
}

async function initialize() {
  $('#historyMonth').value = todayISO().slice(0,7);
  fixDemoSave();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
  if (CLOUD) {
    setBusy(true, 'Cargando acceso…');
    try {
      await initClerk();
      attachClerkSessionListener();
      if (clerk.session) {
        await enterCloudApp();
        return;
      }
    } catch (error) {
      console.warn(error);
      toast(error.message || 'No se pudo cargar el acceso', true);
    } finally {
      setBusy(false);
    }
    showAuth();
  } else if (!loadDemo()) showAuth();
  else showApp();
}
initialize();

// Acceso rápido para dejar el modo demostración limpio antes de una presentación.
function resetDemoData() {
  if (CLOUD) return;
  localStorage.removeItem('obra-demo-db-v2');
  localStorage.removeItem('obra-demo-session');
  localStorage.removeItem('obra-current-project');
  location.reload();
}
window.resetDemoData = resetDemoData;

$('#managePendingEntries').onclick=()=>costGuard(()=>openPendingImputations());
