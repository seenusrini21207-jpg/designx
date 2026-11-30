const byId = id => document.getElementById(id);
const loginView = byId('login-view');
const workspaceView = byId('workspace-view');
const messageBox = byId('global-message');
const workspace = byId('workspace-content');
const state = { user:null, tab:'overview', reader:null, scanControls:null, scanTimer:null, poll:null, students:[], scans:[], scanFilter:'all', studentFilter:'all', searchTimer:null, verifying:false, scannerPaused:false, cameraMode:'esp32', esp32Timer:null, esp32Active:false, autoScan:true, lastScannedCode:null, lastScanTimestamp:0 };

async function api(url, options = {}) {
  const token = localStorage.getItem('campus_token');
  const campusState = localStorage.getItem('campus_state');
  const response = await fetch(url, {
    credentials:'same-origin',
    ...options,
    headers:{
      ...(token ? { 'X-Campus-Session': token, 'Authorization': `Bearer ${token}` } : {}),
      ...(campusState ? { 'X-Campus-State': campusState } : {}),
      ...(options.body && typeof options.body === 'string' ? {'Content-Type':'application/json'} : {}),
      ...(options.headers || {})
    }
  });
  const syncHeader = response.headers && (response.headers.get('x-campus-state') || response.headers.get('X-Campus-State'));
  if (syncHeader) {
    try { localStorage.setItem('campus_state', syncHeader); } catch {}
  }
  const data = await response.json().catch(() => ({}));
  if (data.token) localStorage.setItem('campus_token', data.token);
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}
function escapeHtml(value='') { return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])); }
function showMessage(text, type='info') { messageBox.textContent=text; messageBox.className=`notice ${type}`; messageBox.classList.remove('hidden'); }
function hideMessage() { messageBox.classList.add('hidden'); }
function dateTime(value) { if (!value) return '—'; const date = new Date(value); return Number.isNaN(date.valueOf()) ? String(value) : date.toLocaleString(); }
function roleName(role) { return role === 'bus_staff' ? 'Bus staff' : role === 'staff_passenger' ? 'Staff passenger' : role === 'public_guest' ? 'Public Guest' : role ? role[0].toUpperCase()+role.slice(1) : 'Guest'; }

async function start() {
  try {
    const health = await api('/api/health');
    byId('connection-pill').textContent = health.mode === 'cloud-autonomous' ? 'SERVER ACTIVE · DEMO' : (health.ok ? 'SERVER ACTIVE' : 'DATABASE ISSUE');
    byId('connection-pill').classList.toggle('online', !!health.ok);
  } catch { byId('connection-pill').textContent='SERVER UNAVAILABLE'; }
  try { const {user} = await api('/api/me'); if (user) enterWorkspace(user); } catch { /* Login view remains available. */ }
}

byId('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const error = byId('login-error');
  const button = form.querySelector('button[type=submit]');
  error.textContent=''; button.disabled=true; button.textContent='Signing in…';
  try {
    const result = await api('/api/login', {method:'POST',body:JSON.stringify({role:byId('login-role').value,username:byId('username').value,password:byId('password').value})});
    form.reset(); enterWorkspace(result.user);
  } catch (err) { error.textContent=err.message; }
  finally { button.disabled=false; button.innerHTML='Sign in <span aria-hidden="true">→</span>'; }
});
byId('show-registration').addEventListener('click',()=>{byId('login-form').classList.add('hidden');byId('registration-form').classList.remove('hidden');byId('status-form').classList.add('hidden');loadRegistrationRoutes();setTimeout(initPasswordToggles,30);});
byId('show-login').addEventListener('click',()=>{byId('registration-form').classList.add('hidden');byId('status-form').classList.remove('hidden');byId('login-form').classList.remove('hidden');setTimeout(initPasswordToggles,30);});
byId('registration-form').elements.role.addEventListener('change',e=>{
  const student=e.target.value==='student';
  byId('registration-id-label').firstChild.textContent=student?'Student roll number (6 digits)':'Staff ID / Barcode (8 digits)';
  byId('study-year').classList.toggle('hidden',!student);
  byId('study-year').querySelector('input').required=student;
  byId('registration-form').elements.username.placeholder=student?'e.g. 680377':'e.g. 80000001';
});
async function loadRegistrationRoutes(){try{const d=await api('/api/registration/routes');byId('registration-route').innerHTML='<option value="">Choose a route</option>'+d.routes.map(r=>`<option value="${r.id}">${escapeHtml(r.route_name)}</option>`).join('');}catch(e){byId('registration-route').innerHTML='<option value="">Routes unavailable</option>';}}
byId('registration-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const f=e.currentTarget,d=Object.fromEntries(new FormData(f));
  const error=byId('registration-error');
  error.textContent='';
  const un=String(d.username||'').trim();
  if(d.role==='student'&&!/^\d{6}$/.test(un)){error.textContent='Student roll number must be exactly 6 digits (e.g. 680377).';return;}
  if(d.role==='staff_passenger'&&!/^\d{8}$/.test(un)&&!/^STF[A-Z0-9-]{1,17}$/i.test(un)){error.textContent='Staff barcode must be exactly 8 digits (e.g. 80000001) or STF code.';return;}
  if(d.password!==d.confirmPassword){error.textContent='Passwords do not match.';return;}
  try{
    const result=await api('/api/register',{method:'POST',body:JSON.stringify({...d,username:un,routeId:Number(d.routeId),yearOfStudy:Number(d.yearOfStudy)})});
    f.reset();
    showMessage(`${result.message} Save your ID to check the application status.`,'success');
    byId('status-form').elements.username.value=result.username;
    byId('status-form').classList.remove('hidden');
    byId('registration-form').classList.add('hidden');
    byId('login-form').classList.remove('hidden');
  }catch(err){error.textContent=err.message;}
});
byId('status-form').addEventListener('submit',async e=>{e.preventDefault();const target=byId('status-result');target.textContent='';try{const d=await api(`/api/registration/status/${encodeURIComponent(e.currentTarget.elements.username.value)}`),r=d.request;target.textContent=`${r.status}${r.rejection_reason?`: ${r.rejection_reason}`:''}`;target.className=r.status==='Approved'?'success-text':r.status==='Rejected'?'error-text':'muted';}catch(err){target.textContent=err.message;target.className='error-text';}});

function initPasswordToggles() {
  document.querySelectorAll('input[type="password"]').forEach(input => {
    if (input.dataset.hasToggle) return;
    input.dataset.hasToggle = 'true';

    const wrap = document.createElement('div');
    wrap.className = 'password-field-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'password-toggle-btn';
    toggleBtn.setAttribute('aria-label', 'Toggle password visibility');
    toggleBtn.title = 'Show or hide password';
    toggleBtn.innerHTML = '<span class="eye-icon">👁️</span> <span class="eye-label">Show</span>';

    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const isPass = input.type === 'password';
      input.type = isPass ? 'text' : 'password';
      toggleBtn.innerHTML = isPass
        ? '<span class="eye-icon">🙈</span> <span class="eye-label">Hide</span>'
        : '<span class="eye-icon">👁️</span> <span class="eye-label">Show</span>';
      toggleBtn.classList.toggle('active', isPass);
    });

    wrap.appendChild(toggleBtn);
  });
}
initPasswordToggles();
document.addEventListener('click',event=>{const button=event.target.closest('.decision-form button[name="action"]');if(!button)return;const form=button.form,reject=button.value==='reject';for(const name of ['busId','stopId']){const field=form.elements[name],label=field.closest('label');field.required=!reject;label.classList.toggle('hidden',reject);}form.elements.reason.required=reject;});

byId('logout-button').addEventListener('click', async () => {
  stopScanner(); clearInterval(state.poll); state.user=null;
  localStorage.removeItem('campus_token');
  try { await api('/api/logout',{method:'POST'}); } catch { /* Clear the local screen even if the server went away. */ }
  byId('logout-button').classList.add('hidden'); byId('signed-in-as').classList.add('hidden');
  byId('top-public-scanner')?.classList.remove('hidden');
  workspaceView.classList.add('hidden'); loginView.classList.remove('hidden'); byId('status-form').elements.username.value=''; byId('status-result').textContent=''; byId('status-result').className=''; byId('status-form').classList.remove('hidden'); hideMessage();
});

byId('open-public-scanner-btn')?.addEventListener('click', () => {
  enterWorkspace({ username: 'Public Guest', role: 'public_guest' });
});
byId('top-public-scanner')?.addEventListener('click', () => {
  enterWorkspace({ username: 'Public Guest', role: 'public_guest' });
});

function enterWorkspace(user) {
  state.user=user; state.tab=user.role === 'student' ? 'overview' : user.role === 'admin' ? 'dashboard' : user.role === 'staff_passenger' ? 'staff-info' : 'verify';
  byId('status-form').elements.username.value=''; byId('status-result').textContent=''; byId('status-result').className=''; byId('status-form').classList.add('hidden');
  loginView.classList.add('hidden'); workspaceView.classList.remove('hidden');
  byId('signed-in-as').textContent=`${user.username} · ${roleName(user.role)}`;
  byId('signed-in-as').classList.remove('hidden');
  byId('logout-button').textContent = user.role === 'public_guest' ? 'Sign in' : 'Sign out';
  byId('logout-button').classList.remove('hidden');
  byId('top-public-scanner')?.classList.add('hidden');
  byId('role-label').textContent=`${roleName(user.role).toUpperCase()} ${user.role==='public_guest'?'ACCESS':'WORKSPACE'}`;
  byId('page-title').textContent=user.role==='student' ? 'My transport' : user.role==='admin' ? 'Transport overview' : user.role==='staff_passenger' ? 'Staff transport account' : 'QR Code Scanner';
  drawTabs(); renderTab();
  clearInterval(state.poll);
  if (user.role==='admin') { refreshAdmin(); state.poll=setInterval(()=>{if(state.tab==='dashboard')refreshAdmin();},5000); }
  if (user.role==='bus_staff') { refreshScans(); state.poll=setInterval(refreshScans,5000); }
}

function drawTabs() {
  const tabs=state.user.role==='admin' ? [['dashboard','Overview'],['admin-requests','Registration requests'],['admin-test','QR Scanner'],['admin-staff','Staff fees'],['admin-announcements','Announcements']] : 
  state.user.role==='bus_staff' ? [['verify','QR Scanner'],['announcements','Announcements']] : 
  state.user.role==='public_guest' ? [['verify','QR Scanner']] : 
  state.user.role==='staff_passenger' ? [['staff-info','My staff fees'],['announcements','Announcements']] : 
  [['overview','My fees'],['announcements','Announcements']];
  byId('role-nav').innerHTML=tabs.map(([id,label])=>`<button type="button" class="tab ${state.tab===id?'active':''}" data-tab="${id}">${label}</button>`).join('');
  byId('role-nav').classList.toggle('hidden',tabs.length<=1);
  byId('role-nav').querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{stopScanner();state.tab=button.dataset.tab;if(state.user.role==='admin')byId('page-title').textContent=state.tab==='dashboard'?'Transport overview':state.tab==='admin-staff'?'Staff fees':state.tab==='admin-requests'?'Registration requests':state.tab==='admin-announcements'?'Announcements':'QR Code Scanner';else byId('page-title').textContent=state.tab==='announcements'?'Announcements':state.user.role==='student'?'My transport':['bus_staff','public_guest'].includes(state.user.role)?'QR Code Scanner':'Staff transport account';drawTabs();renderTab();}));
}

function renderTab() {
  stopScanner(); hideMessage();
  if (state.poll) { clearInterval(state.poll); state.poll = null; }
  if (state.tab==='announcements' && ['student','staff_passenger','bus_staff'].includes(state.user.role)) return renderAudienceAnnouncements();
  if (state.user.role==='student') return renderStudent();
  if (state.user.role==='staff_passenger') return renderStaffPortal();
  if (state.user.role==='admin' && state.tab==='admin-staff') return renderAdminStaff();
  if (state.user.role==='admin' && state.tab==='admin-requests') return renderRegistrationRequests();
  if (state.user.role==='admin' && state.tab==='admin-announcements') return renderAdminAnnouncements();
  if (state.user.role==='admin' && state.tab==='admin-test') return renderVerifier({admin:true});
  if (state.user.role==='bus_staff') return renderVerifier();
  if (state.user.role==='public_guest') return renderVerifier({publicGuest:true});
  return renderAdmin();
}

const announcementAudienceLabel = value => ({everyone:'Everyone',students:'Students only',staff:'Staff only'}[value]||value);
function localDateTimeValue(value) { const date=new Date(value);return Number.isNaN(date.valueOf())?'':new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16); }

function renderAnnouncementsBanner(announcements) {
  if (!announcements || !announcements.length) return '';
  const first = announcements[0];
  return `<section class="announcement-banner">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:8px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <span class="announcement-badge">Notice</span>
        <h3 style="margin:0;font-size:15px;color:#fff;">${escapeHtml(first.title)}</h3>
      </div>
      <button type="button" class="button ghost small banner-view-announcements" style="white-space:nowrap;padding:4px 10px;font-size:12px;">All notices (${announcements.length}) →</button>
    </div>
    <p class="announcement-message" style="margin:4px 0 8px 0;color:#cbd5e1;font-size:13px;line-height:1.5;">${escapeHtml(first.message)}</p>
    <div class="announcement-dates"><span>Published ${escapeHtml(dateTime(first.created_at))}</span> · <span>Expires ${escapeHtml(dateTime(first.expires_at))}</span></div>
  </section>`;
}
async function renderAudienceAnnouncements() {
  workspace.innerHTML='<section class="card data-card announcement-section"><div class="section-head"><div><div class="eyebrow">UPDATES</div><h2>Announcements</h2></div></div><div class="empty">Loading announcements…</div></section>';
  const section=workspace.firstElementChild;
  try {const d=await api('/api/announcements');if(!section.isConnected)return;section.innerHTML=`<div class="section-head"><div><div class="eyebrow">UPDATES</div><h2>Announcements</h2></div></div>${d.announcements.length?`<div class="announcement-list">${d.announcements.map(a=>`<article class="announcement-card"><h3>${escapeHtml(a.title)}</h3><p class="announcement-message">${escapeHtml(a.message)}</p><div class="announcement-dates"><span>Published ${escapeHtml(dateTime(a.created_at))}</span><span>Expires ${escapeHtml(dateTime(a.expires_at))}</span></div></article>`).join('')}</div>`:'<div class="empty">No active announcements.</div>'}`;}
  catch(e){if(section.isConnected)section.innerHTML=`<div class="section-head"><h2>Announcements</h2></div><p class="inline-error">${escapeHtml(e.message)}</p>`;}
}
async function renderAdminAnnouncements() {
  workspace.innerHTML=`<section class="card data-card"><div class="section-head"><div><div class="eyebrow">ADMIN</div><h2>Publish an announcement</h2></div></div><form id="announcement-form" class="announcement-form"><label>Title<input name="title" maxlength="150" required></label><label>Message<textarea name="message" maxlength="10000" rows="5" required></textarea></label><div class="announcement-form-row"><label>Audience<select name="audience" required><option value="">Choose audience</option><option value="everyone">Everyone</option><option value="students">Students only</option><option value="staff">Staff only</option></select></label><label>Expiry date and time<input name="expiresAt" type="datetime-local" step="60" required></label></div><div class="button-row"><button id="announcement-submit" class="button primary" type="submit">Publish announcement</button><button id="announcement-cancel" class="button ghost hidden" type="button">Cancel edit</button></div><div id="announcement-form-error" class="form-error" role="alert"></div></form></section><section class="card data-card"><div class="section-head"><div><div class="eyebrow">HISTORY</div><h2>Announcements</h2></div></div><div id="announcement-history" class="announcement-list"><div class="empty">Loading announcements…</div></div></section>`;
  const form=byId('announcement-form'),target=byId('announcement-history'),submit=byId('announcement-submit'),cancel=byId('announcement-cancel'),error=byId('announcement-form-error');
  const resetForm=()=>{form.reset();delete form.dataset.id;error.textContent='';submit.textContent='Publish announcement';cancel.classList.add('hidden');form.elements.expiresAt.min=localDateTimeValue(new Date());};
  resetForm();cancel.addEventListener('click',resetForm);
  const load=async()=>{try{const d=await api('/api/admin/announcements');target.innerHTML=d.announcements.length?d.announcements.map(a=>`<article class="announcement-card admin-announcement" data-id="${a.id}"><div class="section-head"><h3>${escapeHtml(a.title)}</h3><span class="pill">${a.expired?'Expired':a.is_published?'Active':'Unpublished'}</span></div><p class="announcement-message">${escapeHtml(a.message)}</p><div class="announcement-meta"><span>Audience: ${escapeHtml(announcementAudienceLabel(a.audience))}</span><span>Created: ${escapeHtml(dateTime(a.created_at))}</span><span>Expires: ${escapeHtml(dateTime(a.expires_at))}</span></div><div class="button-row"><button class="button secondary" type="button" data-edit="${a.id}">Edit</button><button class="button ghost" type="button" data-delete="${a.id}">Delete</button></div></article>`).join(''):'<div class="empty">No announcements have been published.</div>';target.querySelectorAll('[data-edit]').forEach(button=>button.addEventListener('click',()=>{const a=d.announcements.find(item=>Number(item.id)===Number(button.dataset.edit));if(!a)return;form.dataset.id=a.id;form.elements.title.value=a.title;form.elements.message.value=a.message;form.elements.audience.value=a.audience;form.elements.expiresAt.value=localDateTimeValue(a.expires_at);form.elements.expiresAt.min='';error.textContent='';submit.textContent='Save changes';cancel.classList.remove('hidden');form.scrollIntoView({behavior:'smooth',block:'start'});}));target.querySelectorAll('[data-delete]').forEach(button=>button.addEventListener('click',async()=>{if(!window.confirm('Delete this announcement? This cannot be undone.'))return;try{await api(`/api/admin/announcements/${button.dataset.delete}`,{method:'DELETE'});showMessage('Announcement deleted.','success');if(form.dataset.id===button.dataset.delete)resetForm();await load();}catch(e){showMessage(e.message,'error');}}));}
    catch(e){target.innerHTML=`<p class="inline-error">${escapeHtml(e.message)}</p>`;}};
  form.addEventListener('submit',async event=>{event.preventDefault();error.textContent='';const expiry=new Date(form.elements.expiresAt.value);if(Number.isNaN(expiry.valueOf())){error.textContent='Choose a valid expiry date and time.';return;}const editing=!!form.dataset.id;if(!editing&&expiry.valueOf()<=Date.now()){error.textContent='Expiry must be in the future.';return;}const payload={title:form.elements.title.value.trim(),message:form.elements.message.value.trim(),audience:form.elements.audience.value,expiresAt:expiry.toISOString()};try{await api(editing?`/api/admin/announcements/${form.dataset.id}`:'/api/admin/announcements',{method:editing?'PATCH':'POST',body:JSON.stringify(payload)});showMessage(editing?'Announcement updated.':'Announcement published.','success');resetForm();await load();}catch(e){error.textContent=e.message;}});
  await load();
}

function renderVerifier({admin=false, publicGuest=false}={}) {
  const history = `<section class="card history-card data-card" style="margin-top:1.5rem;"><div class="section-head"><div><div class="eyebrow">RECENT ACTIVITY</div><h2>Verification history</h2></div><span id="history-updated" class="muted small">Updating live</span></div><div id="scan-history" class="table-wrap"></div></section>`;
  let currentEsp32 = localStorage.getItem('esp32_cam_url');
  if (!currentEsp32 || currentEsp32 === '10.177.167.14' || currentEsp32.includes('10.31.220.') || currentEsp32.includes('192.168.1.100')) {
    currentEsp32 = '10.225.33.14';
    localStorage.setItem('esp32_cam_url', currentEsp32);
  }
  const savedEsp32Url = escapeHtml(currentEsp32);
  workspace.innerHTML=`<div class="two-col"><section class="card verify-card"><div class="section-head"><div><div class="eyebrow">${admin?'ADMIN · TRANSIT SCANNER':publicGuest?'PASSENGER BOARDING GATE':'BUS CREW · BOARDING GATE'}</div><h2>Bus Boarding Clearance</h2></div><span class="mini-badge">${admin?'ADMIN TEST':publicGuest?'PUBLIC ACCESS':'CREW ACCESS'}</span></div>
    <p class="muted">Scan student roll QR (6-digit) or staff transit pass (8-digit) to verify boarding clearance.</p>
    
    <div class="camera-source-selector">
      <button type="button" id="source-device-btn" class="button ${state.cameraMode==='device'?'secondary active-source':'ghost'} small">Device Camera</button>
      <button type="button" id="source-esp32-btn" class="button ${state.cameraMode==='esp32'?'secondary active-source':'ghost'} small">ESP32-CAM (Bus Wi-Fi)</button>
    </div>

    <div id="esp32-settings-panel" class="${state.cameraMode==='esp32'?'':'hidden'} esp32-panel">
      <label for="esp32-address">ESP32-CAM Bus Camera Stream Address</label>
      <div class="input-action">
        <input id="esp32-address" type="text" placeholder="e.g. 10.177.167.14" value="${savedEsp32Url}">
        <button id="detect-esp32-btn" class="button secondary" type="button">Auto Detect</button>
        <button id="save-esp32-btn" class="button ghost" type="button">Save</button>
      </div>
      <div class="esp32-notes small muted">
        <span>Proxied automatically to prevent HTTPS security blocks.</span>
        <a href="/api/esp32/firmware" target="_blank" class="download-link">Download Arduino Sketch</a>
      </div>
    </div>

    <div class="camera-frame">
      <video id="camera-video" class="${state.cameraMode==='esp32'?'hidden':''}" muted playsinline></video>
      <canvas id="esp32-canvas" class="${state.cameraMode==='esp32'&&state.esp32Active?'':'hidden'}"></canvas>
      <div id="scan-overlay" class="scan-overlay ${state.esp32Active?'':'hidden'}">
        <div class="scan-target">
          <div class="scan-corner tl"></div>
          <div class="scan-corner tr"></div>
          <div class="scan-corner bl"></div>
          <div class="scan-corner br"></div>
          <div class="scan-laser"></div>
        </div>
        <div id="scan-badge" class="scan-badge">Align QR boarding pass inside frame</div>
      </div>
      <img id="esp32-stream-img" class="hidden" alt="ESP32 Stream" crossorigin="anonymous">
      <div id="camera-placeholder" class="camera-placeholder ${state.esp32Active?'hidden':''}">
        <span class="camera-icon" aria-hidden="true">
          <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 6h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/>
            <path d="M2 11h20"/>
            <circle cx="7" cy="16" r="1.5" fill="currentColor"/>
            <circle cx="17" cy="16" r="1.5" fill="currentColor"/>
            <path d="M6 19v2"/>
            <path d="M18 19v2"/>
          </svg>
        </span>
        <b id="placeholder-title">${state.cameraMode==='esp32'?'ESP32 Bus Camera Stream':'Bus Boarding QR Scanner'}</b>
        <span id="placeholder-desc">${state.cameraMode==='esp32'?'Click Connect Bus Camera to stream from vehicle Wi-Fi.':'Hold student roll QR (6-digit) or staff ID (8-digit) for instant boarding clearance.'}</span>
      </div>
    </div>
    <div id="scanner-message" class="small muted" role="status">Camera ready for passenger boarding. Align QR pass inside frame.</div>
    <div class="button-row">
      <button id="start-camera" class="button secondary" type="button">${state.cameraMode==='esp32'?'Connect Bus Camera':'Start Camera Scanner'}</button>
      <button id="stop-camera" class="button ghost" type="button" disabled>Stop</button>
      <button id="manual-refresh-btn" class="button ghost refresh-btn" type="button" title="Reset boarding gate and clear input">Reset Scanner</button>
      <button id="auto-scan-toggle" class="button ${state.autoScan?'secondary':'ghost'}" type="button" title="Continuous scanning mode">Auto-Scan: ${state.autoScan?'ON':'OFF'}</button>
      <select id="camera-res-select" class="button ghost" title="Camera Resolution">
        <option value="1080" selected>Full HD (1080p / 1600×1200)</option>
        <option value="1024">HD (1024×768)</option>
        <option value="800">SVGA (800×600)</option>
        <option value="640">VGA (640×480)</option>
      </select>
      <button id="esp32-flash-btn" class="button ghost ${state.cameraMode==='esp32'?'':'hidden'}" type="button">Flash: OFF</button>
      <button id="esp32-snap-btn" class="button secondary ${state.cameraMode==='esp32'&&state.esp32Active?'':'hidden'}" type="button">Capture & Scan</button>
      <button id="use-decoded" class="button primary hidden" type="button">Use decoded code</button>
    </div>
    <div class="divider"><span>OR ENTER PASS ID MANUALLY</span></div>
    <form id="verify-form"><label for="roll-input">Student roll number (6-digit) or Staff ID (8-digit)</label><div class="input-action"><input id="roll-input" maxlength="20" autocomplete="off" placeholder="e.g. 680377 (student QR) or 80000001 (staff QR)" required><button class="button primary" type="submit">Verify Pass</button></div></form>
    <div id="verify-result" class="result-slot" aria-live="polite"></div></section>
    <aside class="card side-card"><div class="eyebrow">BOARDING VERIFICATION POLICY</div><h3>Pass verification guidelines</h3><p>Optimized for student 6-digit roll QR codes and staff 8-digit transit passes. Also decodes raw numbers, student portal URLs, and JSON payloads.</p><p class="muted">Hold the QR boarding pass steady inside the reticle frame. Passengers with settled transport fees will receive instant green gate clearance.</p><div class="privacy-note">Camera frames stay in this browser and are not uploaded or saved.</div></aside></div>${history}`;
  byId('verify-form').addEventListener('submit',submitVerification);
  byId('start-camera').addEventListener('click',startScanner);
  byId('stop-camera').addEventListener('click',()=>{stopScanner();byId('scanner-message').textContent='Scanner stopped. Enter a roll number or start scanning again.';});
  byId('manual-refresh-btn')?.addEventListener('click', () => refreshScanner());
  byId('use-decoded').addEventListener('click',()=>{const value=byId('use-decoded').dataset.value;byId('roll-input').value=value;byId('use-decoded').classList.add('hidden');byId('scanner-message').textContent='Decoded value copied to the roll-number field. Confirm it, then check.';byId('roll-input').focus();});

  byId('auto-scan-toggle')?.addEventListener('click', () => {
    state.autoScan = !state.autoScan;
    const btn = byId('auto-scan-toggle');
    if (btn) {
      btn.className = `button ${state.autoScan ? 'secondary' : 'ghost'}`;
      btn.textContent = `⚡ Auto-Scan: ${state.autoScan ? 'ON' : 'OFF'}`;
    }
    byId('scanner-message').textContent = state.autoScan
      ? 'Auto-scan ON: Continuous scanning without stopping after each student.'
      : 'Auto-scan OFF: Camera will pause after each scan.';
  });

  byId('source-device-btn').addEventListener('click',()=>{
    if (state.cameraMode==='device') return;
    stopScanner();
    state.cameraMode='device';
    byId('source-device-btn').className='button secondary active-source small';
    byId('source-esp32-btn').className='button ghost small';
    byId('esp32-settings-panel').classList.add('hidden');
    byId('camera-video').classList.remove('hidden');
    byId('esp32-stream-img').classList.add('hidden');
    byId('esp32-canvas')?.classList.add('hidden');
    byId('esp32-flash-btn')?.classList.add('hidden');
    byId('esp32-snap-btn')?.classList.add('hidden');
    byId('scan-overlay')?.classList.add('hidden');
    byId('placeholder-title').textContent='QR Code Scanner';
    byId('placeholder-desc').textContent='Supports student roll QR (6-digit) and staff QR (8-digit).';
    byId('start-camera').textContent='Start camera';
    byId('scanner-message').textContent='Switched to local device camera.';
  });

  byId('source-esp32-btn').addEventListener('click',()=>{
    if (state.cameraMode==='esp32') return;
    stopScanner();
    state.cameraMode='esp32';
    byId('source-esp32-btn').className='button secondary active-source small';
    byId('source-device-btn').className='button ghost small';
    byId('esp32-settings-panel').classList.remove('hidden');
    byId('camera-video').classList.add('hidden');
    byId('esp32-flash-btn')?.classList.remove('hidden');
    byId('placeholder-title').textContent='ESP32-CAM QR Stream';
    byId('placeholder-desc').textContent='Click Connect ESP32-CAM to stream and scan student & staff QR codes.';
    byId('start-camera').textContent='Connect ESP32-CAM';
    byId('scanner-message').textContent='Switched to ESP32-CAM Wi-Fi camera mode. Enter the board IP/URL above.';
    triggerAutoDetect(true);
  });

  const triggerAutoDetect = async (silent = false) => {
    const btn = byId('detect-esp32-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Scanning…'; }
    if (!silent) byId('scanner-message').textContent = 'Scanning local Wi-Fi network for ESP32-CAM…';
    try {
      const res = await fetch('/api/esp32/discover');
      const data = await res.json();
      if (data.ok && data.ip) {
        byId('esp32-address').value = data.ip;
        localStorage.setItem('esp32_cam_url', data.ip);
        byId('scanner-message').textContent = `✅ ESP32-CAM detected at ${data.ip}! Auto-connecting…`;
        if (state.cameraMode === 'esp32' && !state.esp32Active) {
          startEsp32Scanner();
        }
      } else if (!silent) {
        byId('scanner-message').textContent = '⚠️ ESP32 not detected yet. Check if ESP32 is powered on and connected to Wi-Fi. You can also type its IP manually.';
      }
    } catch (_) {
      if (!silent) byId('scanner-message').textContent = 'Auto-detect failed. Enter IP manually.';
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔍 Auto Detect'; }
    }
  };

  byId('detect-esp32-btn')?.addEventListener('click', () => triggerAutoDetect(false));

  byId('save-esp32-btn').addEventListener('click',()=>{
    const val = byId('esp32-address').value.trim();
    if (val) localStorage.setItem('esp32_cam_url', val);
    byId('scanner-message').textContent='ESP32-CAM stream address saved. Auto-connecting…';
    if (state.cameraMode === 'esp32') startEsp32Scanner();
  });

  byId('camera-res-select')?.addEventListener('change', async (e) => {
    const val = e.target.value;
    const raw = (byId('esp32-address')?.value || localStorage.getItem('esp32_cam_url') || '').trim();
    const label = val === '1080' ? 'Full HD (1080p / 1600×1200)' : val === '1024' ? 'HD 1024×768' : val === '800' ? 'SVGA 800×600' : 'VGA 640×480';
    if (state.cameraMode === 'esp32' && raw) {
      try {
        await fetch(`/api/esp32/resolution?url=${encodeURIComponent(raw)}&res=${val}`);
        byId('scanner-message').textContent = `ESP32 resolution upgraded to ${label}.`;
      } catch (_) {}
    } else if (state.cameraMode === 'device' && state.scanControls) {
      stopScanner();
      startScanner();
      byId('scanner-message').textContent = `Webcam resolution upgraded to ${label}.`;
    }
  });

  refreshScans();
  if (state.poll) clearInterval(state.poll);
  state.poll = setInterval(() => {
    if (byId('scan-history')) refreshScans();
  }, 3500);

  // Auto-connect to ESP32 stream immediately when verifier loads
  if (state.cameraMode === 'esp32') {
    setTimeout(() => {
      if (!state.esp32Active && byId('esp32-canvas')) {
        startEsp32Scanner();
      }
    }, 120);
  }
}

async function submitVerification(event) {
  event.preventDefault();
  if (state.verifying) return;
  const input = byId('roll-input');
  const value = input?.value.trim() || '';
  const button = event.currentTarget.querySelector('button');
  if (!value) {
    showResult('Unable to Verify', 'Enter or scan a barcode/ID to verify.', 'unknown');
    return;
  }
  state.verifying = true;
  if (button) { button.disabled = true; button.textContent = 'Checking…'; }
  try {
    const result = await api('/api/verify', { method: 'POST', body: JSON.stringify({ id: value }) });
    renderVerificationResult(result);
    refreshScans();
    refreshAdmin();
    if (state.tab === 'admin-staff') renderAdminStaff();
  } catch (error) {
    showResult('Unable to Verify — Manual Review Required', `${error.message} Check the server/database or ask an admin to review.`, 'unknown');
  } finally {
    state.verifying = false;
    if (button) { button.disabled = false; button.textContent = 'Verify / board'; }
    scheduleScannerRefresh(2000);
  }
}

function renderVerificationResult(data) {
  // Trigger physical ESP32 hardware LED/Buzzer feedback if ESP32 URL is configured
  const espUrl = localStorage.getItem('esp32_cam_url');
  const isApproved = (data.result === 'Eligible' || !!data.staff);
  if (espUrl && !['live', 'auto'].includes(espUrl.toLowerCase())) {
    fetch(`/api/esp32/feedback?url=${encodeURIComponent(espUrl)}&status=${isApproved ? 'approved' : 'rejected'}`).catch(() => {});
  }

  const scannedVal = String(byId('roll-input')?.value || data.code || '').trim();
  const is8Digit = /^\d{8}$/.test(scannedVal);
  const is6Digit = /^\d{6}$/.test(scannedVal);

  if (data.staff) {
    const c = data.charge || {};
    const title = 'STAFF BOARDING VERIFIED';
    const staffIdDisplay = data.staff.barcode ? `${data.staff.barcode} (${data.staff.code || data.staff.staff_code})` : (data.staff.code || data.staff.staff_code);
    const chargedAmt = Number(c.amount || data.staff.daily_transport_rate || 30).toFixed(2);
    const detail = `Passenger: ${data.staff.full_name || data.staff.name} · Staff ID: ${staffIdDisplay} · Dept: ${data.staff.department || 'Staff'} · Fare charged: ₹${chargedAmt} · Recorded in staff history`;
    showResult(title, detail, 'success');
    
    // Instantly reflect in live verification history table
    const instantRecord = {
      id: Date.now(),
      roll_number: staffIdDisplay,
      scan_type: 'staff',
      staff_name: data.staff.full_name || data.staff.name,
      result: 'Staff boarding recorded',
      created_at: new Date().toISOString()
    };
    state.scans = [instantRecord, ...(state.scans || [])];
    if (byId('scan-history')) drawScans();
    if (byId('admin-scans')) drawAdminScans();
    refreshScans();
    refreshAdmin();
    return;
  }

  const student = data.student;
  let title, detail, kind;
  if (data.result === 'Eligible') {
    title = 'CLEARED FOR BOARDING';
    detail = 'Transport fee paid in full. Boarding approved.';
    kind = 'success';
  } else if (data.result === 'Fee Pending') {
    title = 'BOARDING BLOCKED — FEE PENDING';
    detail = `Outstanding balance: ₹${Number(student?.amount_due || student?.amountDue || 0).toLocaleString('en-IN')}. Please settle dues at the transport desk.`;
    kind = 'pending';
  } else if (data.notOnRecord || !student) {
    if (is8Digit || data.isStaff) {
      title = `STAFF PASS NOT ON RECORD (${scannedVal})`;
      detail = `Staff transit pass "${scannedVal}" scanned, but no matching staff profile was found. Boarding logged for review.`;
    } else if (is6Digit || data.isStudent) {
      title = `STUDENT PASS NOT ON RECORD (${scannedVal})`;
      detail = `Student roll number "${scannedVal}" scanned, but no student transit record was found. Boarding logged for review.`;
    } else {
      title = `UNKNOWN PASS (${scannedVal || 'UNKNOWN'})`;
      detail = `QR code "${scannedVal || data.code || 'Code'}" scanned, but no transport record was found. Logged.`;
    }
    kind = 'unknown';
  } else {
    title = 'MANUAL REVIEW REQUIRED';
    detail = (is8Digit || scannedVal.toUpperCase().startsWith('STF')) ? 'No matching staff transport profile found.' : 'No matching student record found.';
    kind = 'unknown';
  }

  if (student) detail += ` · Passenger: ${student.full_name || student.name} · Roll: ${student.roll_number || student.roll}${student.bus_name || student.bus ? ` · Bus: ${student.bus_name || student.bus}` : ''}${student.stop_name || student.stop ? ` · Stop: ${student.stop_name || student.stop}` : ''}`;
  const time = data.createdAt ? `· Logged ${dateTime(data.createdAt)}` : '· Attempt saved';
  showResult(title, `${detail} ${time}`, kind);

  // Instantly reflect student/general scan in live history tables
  const instantStudent = {
    id: Date.now(),
    roll_number: scannedVal || student?.roll_number || '—',
    scan_type: 'student',
    staff_name: null,
    student_name: student ? (student.full_name || student.name) : (data.notOnRecord ? 'Not on record' : null),
    result: data.result || (data.notOnRecord ? 'Unknown' : 'Eligible'),
    created_at: new Date().toISOString()
  };
  state.scans = [instantStudent, ...(state.scans || [])];
  if (byId('scan-history')) drawScans();
  if (byId('admin-scans')) drawAdminScans();
  refreshScans();
  refreshAdmin();
}

let refreshTimer = null;
let countdownInterval = null;

function scheduleScannerRefresh(delayMs = 2000) {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshScanner();
  }, delayMs);
}

function refreshScanner() {
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  if (countdownInterval) {
    clearInterval(countdownInterval);
    countdownInterval = null;
  }

  // 1. Reset scan lockout state so next QR code can scan immediately
  state.lastScannedCode = null;
  state.lastScanTimestamp = 0;
  state.verifying = false;
  state.scannerPaused = false;

  // 2. Clear manual input
  const input = byId('roll-input');
  if (input) input.value = '';

  // 3. Reset scan-badge and status text
  const badge = byId('scan-badge');
  if (badge) {
    badge.textContent = state.autoScan ? 'Auto-Scan: Ready for next pass' : 'Align QR boarding pass inside frame';
    badge.className = 'scan-badge';
  }
  const status = byId('scanner-message');
  if (status) {
    status.textContent = state.cameraMode === 'esp32'
      ? 'ESP32 Bus Camera stream live. Align passenger QR pass inside frame.'
      : (state.scanControls ? 'Boarding camera active. Align passenger QR pass inside frame.' : 'Gate ready. Align QR pass or enter student roll/staff ID.');
  }

  // 4. Visual refresh pulse on the scanner reticle (.scan-target)
  const target = document.querySelector('.scan-target');
  if (target) {
    target.classList.remove('refreshed-pulse');
    void target.offsetWidth; // trigger reflow
    target.classList.add('refreshed-pulse');
    setTimeout(() => target.classList.remove('refreshed-pulse'), 800);
  }

  // 5. Smoothly fade out previous verification result box
  const box = byId('verify-result');
  if (box && box.firstElementChild) {
    box.style.transition = 'opacity 0.35s ease';
    box.style.opacity = '0';
    setTimeout(() => {
      if (box) {
        box.innerHTML = '';
        box.style.opacity = '1';
      }
    }, 350);
  }
}

function showCameraBanner(title, detail, kind) {
  const badge = byId('scan-badge');
  if (!badge) return;
  badge.textContent = title;
  badge.className = `scan-badge banner-${kind}`;
}

function showResult(title, detail, kind) {
  const box = byId('verify-result');
  box.style.opacity = '1';
  if (countdownInterval) clearInterval(countdownInterval);

  let secondsLeft = 2;
  const accentColor = kind === 'success' ? '#10b981' : kind === 'pending' ? '#f59e0b' : '#ef4444';
  box.innerHTML = `<div class="result ${kind}">
    <strong>${escapeHtml(title)}</strong>
    <span>${escapeHtml(detail)}</span>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px;gap:8px;flex-wrap:wrap;">
      <span class="auto-scan-badge" id="auto-refresh-countdown">Ready for next scan in ${secondsLeft}s</span>
      <button type="button" class="text-button" id="scan-refresh-now" style="font-weight:600;">Reset scanner</button>
    </div>
    <div style="height:3px;background:rgba(255,255,255,0.08);border-radius:2px;overflow:hidden;margin-top:6px;">
      <div id="refresh-progress-bar" style="height:100%;background:${accentColor};width:100%;transition:width 2000ms linear;"></div>
    </div>
  </div>`;

  showCameraBanner(title, detail, kind);

  requestAnimationFrame(() => {
    const bar = byId('refresh-progress-bar');
    if (bar) bar.style.width = '0%';
  });

  countdownInterval = setInterval(() => {
    secondsLeft--;
    const el = byId('auto-refresh-countdown');
    if (el && secondsLeft > 0) {
      el.textContent = `Ready for next scan in ${secondsLeft}s`;
    } else {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  }, 1000);

  byId('scan-refresh-now')?.addEventListener('click', () => {
    if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
    refreshScanner();
  });
}

function handleScannedResult(res) {
  if (!res) return false;
  const rawVal = String(res.getText?.() || res.code || '').trim();
  if (!rawVal) return false;

  const validId = extractValidId(rawVal);
  const status = byId('scanner-message');
  if (validId) {
    const now = Date.now();
    if (state.verifying || state.scannerPaused || (state.lastScannedCode === validId && (now - state.lastScanTimestamp < 4000))) {
      return false;
    }
    state.lastScannedCode = validId;
    state.lastScanTimestamp = now;
    state.scannerPaused = true;

    playScanBeep();
    if (status) status.textContent = `QR code detected: ${validId}! Verifying with database…`;
    const input = byId('roll-input');
    if (input) input.value = validId;

    byId('verify-form')?.requestSubmit();
    return true;
  } else {
    if (status) status.textContent = `Read code: "${rawVal.slice(0, 30)}". Looking for 6-digit roll or STF ID.`;
    const input = byId('roll-input');
    if (input) input.value = rawVal.slice(0, 20);
    return false;
  }
}

function decodeFrameFromCanvas(targetCanvas) {
  if (!targetCanvas || targetCanvas.width < 25 || targetCanvas.height < 25) return null;
  const w = targetCanvas.width;
  const h = targetCanvas.height;
  const targetCtx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!targetCtx) return null;

  let imgData;
  try {
    imgData = targetCtx.getImageData(0, 0, w, h);
  } catch (_) {
    return null;
  }

  // 1. Direct jsQR on full frame
  if (typeof jsQR !== 'undefined') {
    try {
      const qr = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (qr && qr.data) return { getText: () => qr.data, getBarcodeFormat: () => 'QR_CODE' };
    } catch (_) {}
  }

  // Helper: try jsQR on region with padding and multi-threshold sweep
  function tryQrDecodeRegion(x0, y0, cw, ch) {
    if (typeof jsQR === 'undefined' || cw < 25 || ch < 25) return null;
    const pad = 24;
    const pw = cw + pad * 2;
    const ph = ch + pad * 2;
    const padded = new Uint8ClampedArray(pw * ph * 4);
    padded.fill(255);

    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const src = ((y0 + y) * w + (x0 + x)) * 4;
        const dst = ((pad + y) * pw + (pad + x)) * 4;
        padded[dst] = imgData.data[src];
        padded[dst + 1] = imgData.data[src + 1];
        padded[dst + 2] = imgData.data[src + 2];
        padded[dst + 3] = 255;
      }
    }

    // Direct jsQR on padded region
    let q = jsQR(padded, pw, ph, { inversionAttempts: 'attemptBoth' });
    if (q && q.data) return { getText: () => q.data, getBarcodeFormat: () => 'QR_CODE' };

    // Multi-threshold sweep (essential for phone screens with backlight glow and variable lighting)
    for (const t of [95, 85, 105, 120, 75, 135]) {
      const bin = new Uint8ClampedArray(pw * ph * 4);
      for (let i = 0; i < pw * ph; i++) {
        const o = i * 4;
        const lum = (padded[o] * 77 + padded[o + 1] * 150 + padded[o + 2] * 29) >> 8;
        const val = lum < t ? 0 : 255;
        bin[o] = val; bin[o + 1] = val; bin[o + 2] = val; bin[o + 3] = 255;
      }
      q = jsQR(bin, pw, ph, { inversionAttempts: 'attemptBoth' });
      if (q && q.data) return { getText: () => q.data, getBarcodeFormat: () => 'QR_CODE' };

      // Check 270 deg rotation (common phone angle)
      const r270 = new Uint8ClampedArray(pw * ph * 4);
      for (let y = 0; y < ph; y++) {
        for (let x = 0; x < pw; x++) {
          const src = (y * pw + x) * 4;
          const nx = y;
          const ny = pw - 1 - x;
          const dst = (ny * ph + nx) * 4;
          r270[dst] = bin[src]; r270[dst + 1] = bin[src + 1]; r270[dst + 2] = bin[src + 2]; r270[dst + 3] = 255;
        }
      }
      q = jsQR(r270, ph, pw, { inversionAttempts: 'attemptBoth' });
      if (q && q.data) return { getText: () => q.data, getBarcodeFormat: () => 'QR_CODE' };

      // Check 90 deg rotation
      const r90 = new Uint8ClampedArray(pw * ph * 4);
      for (let y = 0; y < ph; y++) {
        for (let x = 0; x < pw; x++) {
          const src = (y * pw + x) * 4;
          const nx = ph - 1 - y;
          const ny = x;
          const dst = (ny * ph + nx) * 4;
          r90[dst] = bin[src]; r90[dst + 1] = bin[src + 1]; r90[dst + 2] = bin[src + 2]; r90[dst + 3] = 255;
        }
      }
      q = jsQR(r90, ph, pw, { inversionAttempts: 'attemptBoth' });
      if (q && q.data) return { getText: () => q.data, getBarcodeFormat: () => 'QR_CODE' };
    }
    return null;
  }

  // 2. Center crops at multiple scale factors
  const sizes = [
    Math.min(Math.round(w * 0.72), Math.round(h * 0.72)),
    Math.min(Math.round(w * 0.88), Math.round(h * 0.88)),
    Math.min(Math.round(w * 0.55), Math.round(h * 0.55))
  ];
  for (const cropSize of sizes) {
    const cx = Math.round((w - cropSize) / 2);
    const cy = Math.round((h - cropSize) / 2);
    const inset = Math.round(cropSize * 0.05);
    const res = tryQrDecodeRegion(cx + inset, cy + inset, cropSize - inset * 2, cropSize - inset * 2);
    if (res) return res;
  }

  // Region decode on full image
  const fullR = tryQrDecodeRegion(0, 0, w, h);
  if (fullR) return fullR;

  // 3. Fallback: ZXing MultiFormatReader
  if (state.reader) {
    try {
      const res = state.reader.decodeFromCanvas(targetCanvas);
      if (res) return res;
    } catch (_) {}
  }

  return null;
}

async function startScanner() {
  if (state.cameraMode === 'esp32') {
    return startEsp32Scanner();
  }
  const status=byId('scanner-message');
  if (!window.isSecureContext && location.hostname!=='localhost' && location.hostname!=='127.0.0.1') { status.textContent='Phone camera access needs HTTPS. Use localhost on this laptop or open this site over a trusted HTTPS origin. Manual entry is available below.'; return; }
  if (!navigator.mediaDevices?.getUserMedia) { status.textContent='Camera access is unavailable in this browser. Allow camera permission or use manual entry.'; return; }
  if (!window.ZXingBrowser?.BrowserMultiFormatReader) { status.textContent='Barcode scanner library did not load. Use manual roll-number entry.'; return; }
  byId('start-camera').disabled=true; status.textContent='Requesting camera permission…';
  try {
    const resVal = byId('camera-res-select')?.value || '1080';
    const idealW = resVal === '1080' ? 1920 : resVal === '1024' ? 1280 : resVal === '800' ? 800 : 640;
    const idealH = resVal === '1080' ? 1080 : resVal === '1024' ? 720 : resVal === '800' ? 600 : 480;
    const constraints = {
      video: {
        width: { ideal: idealW, min: 1280 },
        height: { ideal: idealH, min: 720 },
        facingMode: { ideal: 'environment' }
      }
    };
    const hints = new Map();
    hints.set(ZXingBrowser.DecodeHintType.TRY_HARDER, true);
    hints.set(ZXingBrowser.DecodeHintType.POSSIBLE_FORMATS, [
      ZXingBrowser.BarcodeFormat.QR_CODE,
      ZXingBrowser.BarcodeFormat.CODE_128,
      ZXingBrowser.BarcodeFormat.CODE_39,
      ZXingBrowser.BarcodeFormat.CODE_93,
      ZXingBrowser.BarcodeFormat.CODABAR,
      ZXingBrowser.BarcodeFormat.EAN_13,
      ZXingBrowser.BarcodeFormat.EAN_8,
      ZXingBrowser.BarcodeFormat.UPC_A,
      ZXingBrowser.BarcodeFormat.UPC_E,
      ZXingBrowser.BarcodeFormat.ITF,
      ZXingBrowser.BarcodeFormat.DATA_MATRIX,
      ZXingBrowser.BarcodeFormat.PDF_417,
      ZXingBrowser.BarcodeFormat.AZTEC
    ]);
    state.reader=new ZXingBrowser.BrowserMultiFormatReader(hints);
    state.scanControls=await state.reader.decodeFromConstraints(constraints,byId('camera-video'),(result,error)=>{
      if (!result) return;
      const rawText=String(result.getText()||'').trim();
      const validId=extractValidId(rawText);
      if (!validId) return;
      handleScannedResult({ getText: () => validId, getBarcodeFormat: () => result.getBarcodeFormat?.() });
    });

    // High-speed companion QR loop (using jsQR with threshold sweep & rotations)
    const video = byId('camera-video');
    const vCanvas = document.createElement('canvas');
    state.videoScanActive = true;
    const scanVideoLoop = () => {
      if (!state.videoScanActive || !state.scanControls) return;
      if (video && video.videoWidth > 40 && !state.verifying && !state.scannerPaused) {
        vCanvas.width = video.videoWidth;
        vCanvas.height = video.videoHeight;
        const vCtx = vCanvas.getContext('2d', { willReadFrequently: true });
        if (vCtx) {
          vCtx.drawImage(video, 0, 0, vCanvas.width, vCanvas.height);
          const r = decodeFrameFromCanvas(vCanvas);
          if (r) {
            handleScannedResult(r);
          }
        }
      }
      setTimeout(() => {
        if (state.videoScanActive && state.scanControls) {
          requestAnimationFrame(scanVideoLoop);
        }
      }, 100);
    };
    requestAnimationFrame(scanVideoLoop);

    byId('camera-placeholder').classList.add('hidden');
    byId('scan-overlay')?.classList.remove('hidden');
    byId('stop-camera').disabled=false; status.textContent='Camera is active. Align QR code within frame; student (6-digit) and staff (8-digit) QR codes are detected instantly.';
    state.scanTimer=setTimeout(()=>{if(state.scanControls)status.textContent='No QR code detected yet. Ensure good lighting or hold closer, or enter the ID manually.';},15000);
  } catch (error) {
    stopScanner();
    const message=error?.name==='NotAllowedError' ? 'Camera permission was denied. Allow access in browser settings or use manual entry.' : error?.name==='NotFoundError' ? 'No camera was found. Use manual roll-number entry.' : 'Could not start the camera. Check permissions, use HTTPS on your phone, or enter the roll manually.';
    status.textContent=message;
  } finally { byId('start-camera').disabled=false; }
}

function playScanBeep() {
  try {
    const actx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = actx.createOscillator();
    const gain = actx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, actx.currentTime);
    gain.gain.setValueAtTime(0.25, actx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, actx.currentTime + 0.15);
    osc.connect(gain);
    gain.connect(actx.destination);
    osc.start();
    osc.stop(actx.currentTime + 0.15);
  } catch (_) {}
}

function extractValidId(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  // Strip Code 39 asterisks e.g. *680377* or *80000001*
  s = s.replace(/^\*+|\*+$/g, '').trim();

  // 1. Direct match: pure 6-digit student roll number
  if (/^\d{6}$/.test(s)) return s;

  // 2. Direct match: pure 8-digit staff barcode
  if (/^\d{8}$/.test(s)) return s;

  // 3. Direct match: STF staff code
  if (/^STF\d{3,17}$/i.test(s)) return s.toUpperCase();

  // 4. QR Code JSON payload (e.g. {"rollNumber":"680377"}, {"id":"80000001"}, etc.)
  if (s.startsWith('{') && s.endsWith('}')) {
    try {
      const obj = JSON.parse(s);
      const val = obj.rollNumber || obj.roll_number || obj.roll || obj.studentId || obj.staffId || obj.staff_code || obj.staffCode || obj.barcode || obj.id || obj.code;
      if (val) {
        const sub = extractValidId(String(val));
        if (sub) return sub;
      }
    } catch (_) {}
  }

  // 5. QR Code URL (e.g. https://domain.edu/verify?id=680377 or ?roll=680377)
  if (s.includes('http://') || s.includes('https://') || s.includes('?') || s.includes('#')) {
    try {
      const qMatch = s.match(/[?&#](?:id|roll|rollNumber|roll_number|staff|staffId|code|barcode)=([A-Za-z0-9]+)/i);
      if (qMatch && qMatch[1]) {
        const sub = extractValidId(qMatch[1]);
        if (sub) return sub;
      }
    } catch (_) {}
  }

  // 6. QR Code text with explicit labels (e.g. "Roll: 680377", "Staff ID: 80000001", "STU680377")
  const mLabelRoll = s.match(/(?:roll\s*(?:no\.?|number)?|student\s*(?:id)?|stu)\s*[:=-]?\s*(\d{6})\b/i);
  if (mLabelRoll) return mLabelRoll[1];

  const mLabelStaff = s.match(/(?:staff\s*(?:id|code|no\.?)?|employee|emp)\s*[:=-]?\s*(\d{8})\b/i);
  if (mLabelStaff) return mLabelStaff[1];

  // 7. Embedded STF staff ID
  const mStf = s.match(/\b(STF\d{3,17})\b/i);
  if (mStf) return mStf[1].toUpperCase();

  // 8. Embedded 8-digit staff barcode in general QR text
  const mStaff8 = s.match(/\b(\d{8})\b/);
  if (mStaff8) return mStaff8[1];

  // 9. Embedded 6-digit student roll number in general QR text
  const mRoll = s.match(/\b(\d{6})\b/);
  if (mRoll) return mRoll[1];

  // 10. Fallback: return the QR code raw text
  return s;
}

function startEsp32Scanner() {
  const status = byId('scanner-message');
  let raw = (byId('esp32-address')?.value || localStorage.getItem('esp32_cam_url') || '10.225.33.14').trim();
  if (raw === '10.177.167.14') raw = '10.225.33.14';
  if (byId('esp32-address')) byId('esp32-address').value = raw;

  stopScanner();
  const canvas = byId('esp32-canvas');
  const img = byId('esp32-stream-img');
  const video = byId('camera-video');
  const placeholder = byId('camera-placeholder');
  const overlay = byId('scan-overlay');
  const snapBtn = byId('esp32-snap-btn');
  const flashBtn = byId('esp32-flash-btn');

  if (video) video.classList.add('hidden');
  if (img) img.classList.add('hidden');
  if (canvas) canvas.classList.remove('hidden');
  if (placeholder) placeholder.classList.add('hidden');
  if (overlay) overlay.classList.remove('hidden');
  if (snapBtn) snapBtn.classList.remove('hidden');

  state.esp32Active = true;
  byId('stop-camera').disabled = false;
  byId('start-camera').disabled = true;

  if (!raw || raw.toLowerCase() === 'live' || raw.toLowerCase() === 'auto') {
    status.textContent = 'Listening for ESP32-CAM uploads via /api/esp32/scan-image...';
    const ctx = canvas.getContext('2d');
    state.esp32Timer = setInterval(async () => {
      if (!state.esp32Active) return;
      try {
        const res = await fetch('/api/esp32/status');
        const st = await res.json();
        if (st.hasFrame) {
          const liveImg = new Image();
          liveImg.crossOrigin = 'anonymous';
          liveImg.onload = () => {
            canvas.width = liveImg.naturalWidth || 640;
            canvas.height = liveImg.naturalHeight || 480;
            ctx.drawImage(liveImg, 0, 0, canvas.width, canvas.height);
          };
          liveImg.src = '/api/esp32/live.jpg?t=' + Date.now();
          if (st.info?.code) {
            status.textContent = `ESP32 verified: ${st.info.code} (${st.info.result || 'Processed'})`;
            byId('roll-input').value = st.info.code;
          } else {
            status.textContent = 'Live ESP32 frame active. Ready for passenger card.';
          }
        }
      } catch (_) {}
    }, 1000);
    byId('start-camera').disabled = false;
    return;
  }

  localStorage.setItem('esp32_cam_url', raw);
  status.textContent = `Connecting to ESP32-CAM at ${raw}…`;

  // Flash LED toggle handler
  if (flashBtn) {
    let isFlashOn = false;
    flashBtn.onclick = async () => {
      isFlashOn = !isFlashOn;
      flashBtn.textContent = isFlashOn ? '💡 Flash: ON' : '💡 Flash: OFF';
      fetch(`/api/esp32/flash?url=${encodeURIComponent(raw)}&state=${isFlashOn ? '1' : '0'}`).catch(() => {});
    };
  }

  // Initialize ZXing with TRY_HARDER and all barcode formats
  const hints = new Map();
  hints.set(3, true); // DecodeHintType.TRY_HARDER
  hints.set(2, [
    ZXingBrowser.BarcodeFormat.QR_CODE,
    ZXingBrowser.BarcodeFormat.CODE_128,
    ZXingBrowser.BarcodeFormat.CODE_39,
    ZXingBrowser.BarcodeFormat.CODE_93,
    ZXingBrowser.BarcodeFormat.EAN_13,
    ZXingBrowser.BarcodeFormat.EAN_8,
    ZXingBrowser.BarcodeFormat.ITF,
    ZXingBrowser.BarcodeFormat.UPC_A,
    ZXingBrowser.BarcodeFormat.UPC_E,
    ZXingBrowser.BarcodeFormat.CODABAR,
    ZXingBrowser.BarcodeFormat.DATA_MATRIX,
    ZXingBrowser.BarcodeFormat.PDF_417,
    ZXingBrowser.BarcodeFormat.AZTEC
  ]);
  const reader = new ZXingBrowser.BrowserMultiFormatReader(hints);

  const cropCanvas = document.createElement('canvas');
  const cropCtx = cropCanvas.getContext('2d');
  const ctx = canvas.getContext('2d');
  let frameCount = 0;
  let fetching = false;
  let decoding = false;

  let nativeDetector = null;
  if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
    try {
      nativeDetector = new window.BarcodeDetector();
    } catch (_) {}
  }

  async function doDecode() {
    return decodeFrameFromCanvas(canvas);
  }

  // Hook manual snap button
  if (snapBtn) {
    snapBtn.onclick = async () => {
      status.textContent = 'Scanning frame in high detail…';
      const r = await doDecode();
      if (r && handleScannedResult(r)) return;

      // Server-side deep decode fallback
      canvas.toBlob(async (blob) => {
        if (!blob) return;
        try {
          const resp = await fetch('/api/esp32/decode', {
            method: 'POST',
            headers: { 'Content-Type': 'image/jpeg' },
            body: blob
          });
          const data = await resp.json();
          if (data.ok && data.code) {
            handleScannedResult({ getText: () => data.code });
          } else {
            status.textContent = 'No QR code detected. Ensure QR code is flat, well-lit, and inside frame.';
          }
        } catch (e) {
          status.textContent = 'Server scan: ' + e.message;
        }
      }, 'image/jpeg', 0.9);
    };
  }

  async function fetchNextFrame() {
    if (!state.esp32Active) return;
    if (fetching) return;
    fetching = true;

    const frameImg = new Image();
    frameImg.crossOrigin = 'anonymous';

    frameImg.onload = async () => {
      fetching = false;
      if (!state.esp32Active) return;

      if (canvas.width !== frameImg.naturalWidth && frameImg.naturalWidth > 0) {
        canvas.width = frameImg.naturalWidth;
        canvas.height = frameImg.naturalHeight;
      }
      ctx.drawImage(frameImg, 0, 0, canvas.width, canvas.height);

      if (frameCount === 0) {
        status.textContent = 'ESP32-CAM stream live! Align QR code inside the green square frame.';
      }
      frameCount++;

      // Decode every 2 frames (~12 checks per second)
      if (frameCount % 2 === 0 && !state.verifying && !state.scannerPaused && !decoding) {
        decoding = true;
        try {
          const res = await doDecode();
          if (res) {
            handleScannedResult(res);
          }
        } catch (_) {}
        decoding = false;
      }

      if (state.esp32Active) {
        state.scanTimer = setTimeout(fetchNextFrame, 35);
      }
    };

    let fallbackAttempted = false;
    frameImg.onerror = () => {
      fetching = false;
      if (!state.esp32Active) return;
      if (location.protocol === 'https:' && !fallbackAttempted) {
        fallbackAttempted = true;
        frameImg.src = `http://127.0.0.1:3000/api/esp32/frame?url=${encodeURIComponent(raw)}&t=${Date.now()}`;
        return;
      }
      state.scanTimer = setTimeout(fetchNextFrame, 200);
    };

    let targetUrl;
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      targetUrl = `/api/esp32/frame?url=${encodeURIComponent(raw)}&t=${Date.now()}`;
    } else if (location.protocol === 'https:') {
      targetUrl = `http://${raw}/?t=${Date.now()}`;
    } else {
      targetUrl = `/api/esp32/frame?url=${encodeURIComponent(raw)}&t=${Date.now()}`;
    }
    frameImg.src = targetUrl;
  }

  fetchNextFrame();
  byId('start-camera').disabled = false;
}

function stopScanner() {
  clearTimeout(state.scanTimer); state.scanTimer = null;
  if (state.esp32Timer) { clearInterval(state.esp32Timer); state.esp32Timer = null; }
  state.esp32Active = false;
  state.videoScanActive = false;
  try { state.scanControls?.stop(); } catch { /* Camera may already have stopped. */ }
  state.scanControls = null;

  const canvas = byId('esp32-canvas');
  if (canvas) canvas.classList.add('hidden');
  const img = byId('esp32-stream-img');
  if (img) { img.src = ''; img.classList.add('hidden'); }
  const video = byId('camera-video');
  if (video && state.cameraMode === 'device') video.classList.remove('hidden');
  const placeholder = byId('camera-placeholder');
  if (placeholder) placeholder.classList.remove('hidden');
  const overlay = byId('scan-overlay');
  if (overlay) overlay.classList.add('hidden');
  const snapBtn = byId('esp32-snap-btn');
  if (snapBtn) snapBtn.classList.add('hidden');

  const stop = byId('stop-camera'); if (stop) stop.disabled = true;
  const start = byId('start-camera'); if (start) start.disabled = false;
}

async function refreshScans() {
  try {
    const data = await api('/api/staff/scans');
    state.scans = data.scans || [];
    drawScans();
    if (byId('admin-scans')) drawAdminScans();
    if (byId('history-updated')) byId('history-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (error) {
    if (byId('scan-history')) byId('scan-history').innerHTML = `<p class="inline-error">${escapeHtml(error.message)}</p>`;
  }
}
function drawScans() {
  const target = byId('scan-history');
  if (!target) return;
  if (!state.scans || !state.scans.length) {
    target.innerHTML = '<div class="empty">No verification attempts yet.</div>';
    return;
  }
  target.innerHTML = `<table><thead><tr><th>Time</th><th>QR / ID</th><th>Passenger</th><th>Type</th><th>Result</th></tr></thead><tbody>${state.scans.map(scan => {
    const isStaff = scan.scan_type === 'staff' || !!scan.staff_name;
    const name = scan.staff_name || scan.student_name || 'Not on record';
    const typeLabel = isStaff ? 'Staff transit pass' : scan.scan_type === 'student' ? 'Student pass' : (scan.scan_type || 'Unknown');
    return `<tr>
      <td>${escapeHtml(dateTime(scan.created_at))}</td>
      <td><b>${escapeHtml(scan.roll_number || '—')}</b></td>
      <td>${escapeHtml(name)}</td>
      <td><span class="pill ${isStaff ? 'pill-staff' : 'pill-student'}">${escapeHtml(typeLabel)}</span></td>
      <td>${resultBadge(scan.result, isStaff)}</td>
    </tr>`;
  }).join('')}</tbody></table>`;
}

async function renderAdmin() {
  workspace.innerHTML = `<div id="admin-stats" class="stats-grid"><div class="stat-card"><span>Total students</span><b>—</b></div><div class="stat-card"><span>Eligible to board</span><b>—</b></div><div class="stat-card"><span>Fee pending</span><b>—</b></div><div class="stat-card"><span>Scans today</span><b>—</b></div></div>
    <section class="card data-card"><div class="section-head"><div><div class="eyebrow">TRANSPORT ROSTER</div><h2>Students</h2></div><span id="roster-count" class="muted small"></span></div><div class="filters"><label class="search-label">Search name or six-digit roll<input id="student-search" placeholder="Name or e.g. 680377" autocomplete="off"></label><label>Status<select id="student-status"><option value="all">All fee statuses</option><option value="Paid">Paid</option><option value="Pending">Pending</option></select></label></div><div id="student-table" class="table-wrap"></div></section>
    <section class="card data-card"><div class="section-head"><div><div class="eyebrow">LATEST ACTIVITY</div><h2>Verification history</h2></div><div class="filters"><label class="filter-label">Passenger type<select id="scan-type"><option value="all">All passenger types</option><option value="staff">Staff transit pass</option><option value="student">Student pass</option></select></label><label class="filter-label">Result<select id="scan-status"><option value="all">All results</option><option value="Staff boarding recorded">Staff boarding verified</option><option value="Eligible">Eligible (Student)</option><option value="Fee Pending">Fee Pending (Student)</option><option value="Unknown/Unable to Verify">Unknown / Not on record</option></select></label></div></div><div id="admin-scans" class="table-wrap"></div></section>`;
  byId('student-search').addEventListener('input', () => { clearTimeout(state.searchTimer); state.searchTimer = setTimeout(loadStudents, 250); });
  byId('student-status').addEventListener('change', event => { state.studentFilter = event.target.value; drawStudents(); });
  byId('scan-type').addEventListener('change', event => { state.scanTypeFilter = event.target.value; drawAdminScans(); });
  byId('scan-status').addEventListener('change', event => { state.scanFilter = event.target.value; drawAdminScans(); });
  await refreshAdmin();
}
async function refreshAdmin() {
  if (!state.user || state.user.role !== 'admin') return;
  try {
    const [summary] = await Promise.all([api('/api/admin/summary')]);
    if (state.tab !== 'dashboard' || !byId('admin-stats')) return;
    state.scans = summary.recent || [];
    const total = Number(summary.students.total) || 0;
    const pending = Number(summary.pending) || 0;
    byId('admin-stats').innerHTML = `<div class="stat-card"><span>Total students</span><b>${total}</b><small>In transport roster</small></div><div class="stat-card"><span>Eligible to board</span><b>${Math.max(0, total - pending)}</b><small>Fee status paid</small></div><div class="stat-card"><span>Fee pending</span><b>${pending}</b><small>Require fee follow-up</small></div><div class="stat-card"><span>Scans today</span><b>${Number(summary.todayScans) || 0}</b><small>Verification attempts</small></div>`;
    await loadStudents();
    drawAdminScans();
    byId('last-updated').textContent = `Refreshed ${new Date().toLocaleTimeString()}`;
  } catch (error) { showMessage(error.message, 'error'); }
}
async function loadStudents() {
  const search = byId('student-search')?.value || '';
  try { const data = await api(`/api/admin/students?search=${encodeURIComponent(search)}`); state.students = data.students || []; drawStudents(); }
  catch (error) { const target = byId('student-table'); if (target) target.innerHTML = `<p class="inline-error">${escapeHtml(error.message)}</p>`; }
}
function drawStudents() {
  const target = byId('student-table'); if (!target) return;
  const rows = state.students.filter(student => state.studentFilter === 'all' || student.fee_status === state.studentFilter);
  byId('roster-count').textContent = `${rows.length} shown · search returns up to 100`;
  if (!rows.length) { target.innerHTML = '<div class="empty">No matching student records.</div>'; return; }
  target.innerHTML = `<table><thead><tr><th>Student</th><th>Roll number</th><th>Department / year</th><th>Bus / stop</th><th>Fee status</th><th>Amount due</th></tr></thead><tbody>${rows.map(s => `<tr><td><b>${escapeHtml(s.full_name)}</b></td><td>${escapeHtml(s.roll_number)}</td><td>${escapeHtml(s.department)} · Year ${escapeHtml(s.year_of_study)}</td><td>${escapeHtml(s.bus_name || '—')}<small class="table-sub">${escapeHtml(s.stop_name || '')}</small></td><td>${resultBadge(s.fee_status)}</td><td>₹${Number(s.amount_due || 0).toLocaleString('en-IN')}</td></tr>`).join('')}</tbody></table>`;
}
function drawAdminScans() {
  const target = byId('admin-scans');
  if (!target) return;
  const statusFilter = state.scanFilter || 'all';
  const typeFilter = state.scanTypeFilter || 'all';
  const rows = (state.scans || []).filter(scan => {
    const isStaff = scan.scan_type === 'staff' || !!scan.staff_name;
    if (typeFilter === 'staff' && !isStaff) return false;
    if (typeFilter === 'student' && isStaff) return false;
    if (statusFilter !== 'all') {
      if (statusFilter === 'Staff boarding recorded') {
        if (!isStaff && !String(scan.result).toLowerCase().includes('staff')) return false;
      } else if (scan.result !== statusFilter) {
        return false;
      }
    }
    return true;
  });
  if (!rows.length) {
    target.innerHTML = '<div class="empty">No matching verification attempts.</div>';
    return;
  }
  target.innerHTML = `<table><thead><tr><th>Time</th><th>QR / ID</th><th>Passenger</th><th>Type</th><th>Result</th></tr></thead><tbody>${rows.map(scan => {
    const isStaff = scan.scan_type === 'staff' || !!scan.staff_name;
    const name = scan.staff_name || scan.student_name || 'Not on record';
    const typeLabel = isStaff ? 'Staff transit pass' : scan.scan_type === 'student' ? 'Student pass' : (scan.scan_type || 'Unknown');
    return `<tr>
      <td>${escapeHtml(dateTime(scan.created_at))}</td>
      <td><b>${escapeHtml(scan.roll_number || '—')}</b></td>
      <td>${escapeHtml(name)}</td>
      <td><span class="pill ${isStaff ? 'pill-staff' : 'pill-student'}">${escapeHtml(typeLabel)}</span></td>
      <td>${resultBadge(scan.result, isStaff)}</td>
    </tr>`;
  }).join('')}</tbody></table>`;
}
function resultBadge(result, isStaff = false) {
  const isStaffResult = isStaff || String(result).toLowerCase().includes('staff');
  const isSuccess = result === 'Eligible' || result === 'Paid' || isStaffResult || String(result).toLowerCase().includes('recorded') || String(result).toLowerCase().includes('verified');
  const isPending = result === 'Fee Pending' || result === 'Pending';
  const kind = isSuccess ? 'success' : isPending ? 'pending' : 'unknown';
  const label = isStaffResult ? 'Staff verified · ₹30' : escapeHtml(result);
  return `<span class="badge ${kind}">${label}</span>`;
}

async function renderStudent() {
  workspace.innerHTML='<div class="student-loading card">Loading your transport record…</div>';
  try {
    const {student}=await api('/api/student/me');
    const paid=student.fee_status==='Paid';
    workspace.innerHTML=`<section class="student-hero card"><div class="eyebrow">YOUR TRANSPORT RECORD</div><h2>${escapeHtml(student.full_name)}</h2><p class="muted">${escapeHtml(student.roll_number)} · ${escapeHtml(student.department)} · Year ${escapeHtml(student.year_of_study)}</p><div class="student-status ${paid?'success':'pending'}"><span>${paid?'FEE PAID':'FEE PENDING'}</span>${paid?'Your transport fee is paid.':`Amount due: ₹${Number(student.amount_due||0).toLocaleString('en-IN')}`}</div><div class="student-details"><div><span>Assigned bus</span><b>${escapeHtml(student.bus_name||'Not assigned')}</b></div><div><span>Assigned stop</span><b>${escapeHtml(student.stop_name||'Not assigned')}</b></div><div><span>Fee status</span><b>${escapeHtml(student.fee_status)}</b></div></div></section><p class="muted privacy-copy">You are viewing the transport record linked to your signed-in account.</p>`;
  } catch (error) { workspace.innerHTML=`<div class="card inline-error">${escapeHtml(error.message)}</div>`; }
}

async function renderAdminStaff() {
  workspace.innerHTML='<section class="card data-card"><div class="section-head"><div><div class="eyebrow">ADMIN</div><h2>Staff daily charges and balances</h2></div></div><p class="muted">Rate changes apply to future boardings; saved charges are preserved. ₹30.00 is charged per verified scan.</p><div id="admin-staff-table">Loading staff records…</div><div id="staff-history-drawer"></div></section>';
  try {
    const d=await api('/api/admin/staff');
    const t=byId('admin-staff-table');
    t.innerHTML=`<div class="table-wrap"><table><thead><tr><th>Staff</th><th>Department</th><th>Rate / Scan</th><th>Total Scans</th><th>Charges</th><th>Paid</th><th>Balance</th><th>Set rate</th><th>History</th></tr></thead><tbody>${d.staff.map(s=>`<tr><td>${escapeHtml(s.barcode ? `${s.barcode} (${s.staff_code})` : s.staff_code)} · ${escapeHtml(s.full_name)}</td><td>${escapeHtml(s.department)}</td><td>₹${Number(s.daily_transport_rate || 30).toFixed(2)}</td><td>${s.chargeable_days || 0}</td><td>₹${Number(s.total_charges || 0).toFixed(2)}</td><td>₹${Number(s.total_payments || 0).toFixed(2)}</td><td>₹${Number(s.balance || 0).toFixed(2)}</td><td><form class="rate-form" data-id="${s.id}"><input type="number" min="0" step="0.01" value="${s.daily_transport_rate || 30}" required><button class="button secondary">Save</button></form></td><td><button class="button ghost staff-history-btn" data-id="${s.id}" data-name="${escapeHtml(s.full_name)}">View history</button></td></tr>`).join('')}</tbody></table></div>`;
    t.querySelectorAll('.rate-form').forEach(f=>f.addEventListener('submit',async e=>{
      e.preventDefault();
      try{
        await api(`/api/admin/staff/${f.dataset.id}/rate`,{method:'PATCH',body:JSON.stringify({dailyRate:Number(f.querySelector('input').value)})});
        renderAdminStaff();
      }catch(err){showMessage(err.message,'error');}
    }));
    t.querySelectorAll('.staff-history-btn').forEach(b => b.addEventListener('click', async () => {
      const drawer = byId('staff-history-drawer');
      drawer.innerHTML = `<section class="card data-card"><p>Loading history for ${escapeHtml(b.dataset.name)}…</p></section>`;
      try {
        const hist = await api(`/api/admin/staff/${b.dataset.id}/history`);
        drawer.innerHTML = `<section class="card data-card" style="margin-top:1.5rem;border-color:var(--brand-primary);"><div class="section-head"><div><div class="eyebrow">AUDIT LOG</div><h2>History: ${escapeHtml(b.dataset.name)}</h2></div><button class="button ghost small" id="close-drawer-btn">Close</button></div>
          ${staffScansTable('Boarding scan history', (hist.scans||[]).map(x=>({date:x.created_at,roll:x.roll_number,result:x.result,amount:30})))}
          ${historyTable('Boarding charges', (hist.charges||[]).map(x=>({date:x.created_at||x.boarding_date,amount:x.amount,reference:`₹${Number(x.daily_rate||30).toFixed(2)} / scan`})))}
          ${historyTable('Payment history', (hist.payments||[]).map(x=>({date:x.created_at,amount:x.amount,reference:x.reference})))}
        </section>`;
        byId('close-drawer-btn')?.addEventListener('click', () => { drawer.innerHTML = ''; });
        drawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch (err) {
        drawer.innerHTML = `<section class="card inline-error">${escapeHtml(err.message)}</section>`;
      }
    }));
  } catch(e) { workspace.innerHTML=`<section class="card inline-error">${escapeHtml(e.message)}</section>`; }
}

async function renderStaffPortalData() {
  workspace.innerHTML='<section class="card">Loading your staff account…</section>';
  try {
    const [d, annData] = await Promise.all([
      api('/api/staff-passenger/me'),
      api('/api/announcements').catch(() => ({ announcements: [] }))
    ]);
    const s=d.staff,t=d.totals,balance=Math.max(0,Number(t.charges)-Number(t.payments));
    const bannerHtml = renderAnnouncementsBanner(annData?.announcements || []);
    workspace.innerHTML=`${bannerHtml}<section class="student-hero card">
      <div class="eyebrow">STAFF PASSENGER · TRANSIT ACCOUNT</div>
      <h2>${escapeHtml(s.full_name)}</h2>
      <p class="muted">${escapeHtml(s.barcode ? `${s.barcode} · ${s.staff_code}` : s.staff_code)} · ${escapeHtml(s.department)}</p>
      <div class="student-details">
        <div><span>Assigned bus</span><b>${escapeHtml(s.bus_name||'All Campus Buses')}</b></div>
        <div><span>Route</span><b>${escapeHtml(s.route_name||'Campus Routes')}</b></div>
        <div><span>Boarding stop</span><b>${escapeHtml(s.stop_name||'Main Campus')}</b></div>
        <div><span>Fare per scan</span><b>₹${Number(s.daily_transport_rate || 30).toFixed(2)}</b></div>
        <div><span>All boarding charges</span><b>₹${Number(t.charges).toFixed(2)}</b></div>
        <div><span>Total payments</span><b>₹${Number(t.payments).toFixed(2)}</b></div>
        <div><span>Balance outstanding</span><b>₹${balance.toFixed(2)}</b></div>
      </div>
      <form id="staff-payment" class="payment-form">
        <label>Make simulated payment (up to ₹${balance.toFixed(2)})
          <input name="amount" type="number" min="0.01" max="${balance}" step="0.01" value="${balance > 0 ? balance.toFixed(2) : ''}" required ${balance<=0?'disabled':''}>
        </label>
        <button class="button primary" ${balance<=0?'disabled':''}>Make simulated payment</button>
        <small>Simulated campus transit clearing. No real money is transferred.</small>
      </form>
    </section>
    ${staffScansTable('Boarding scan history', (d.scans || []).map(x => ({ date: x.created_at, roll: x.roll_number, result: x.result, amount: 30 })))}
    ${historyTable('Boarding charge history', (d.charges || []).map(x => ({ date: x.created_at || x.boarding_date, amount: x.amount, reference: `Boarding charge (₹${Number(x.daily_rate || 30).toFixed(2)} / scan)` })))}
    ${historyTable('Payment history', (d.payments || []).map(x => ({ date: x.created_at, amount: x.amount, reference: x.reference })))}
    <section class="card data-card">
      <div class="section-head"><div><div class="eyebrow">MONTHLY SUMMARY</div><h2>Monthly usage</h2></div></div>
      ${historyTable('Monthly charges', (d.monthly || []).map(x => ({ date: x.month, amount: x.charges, reference: `${x.chargeable_days} boarding scans` })))}
    </section>`;
    workspace.querySelector('.banner-view-announcements')?.addEventListener('click', () => {
      state.tab = 'announcements';
      byId('page-title').textContent = 'Announcements';
      drawTabs();
      renderTab();
    });
    byId('staff-payment').addEventListener('submit',async e=>{
      e.preventDefault();
      const f=e.currentTarget,b=f.querySelector('button');
      b.disabled=true;
      try{
        const p=await api('/api/staff-passenger/payment',{method:'POST',body:JSON.stringify({amount:Number(f.amount.value),requestKey:crypto.randomUUID()})});
        showMessage(`Simulated payment recorded: ${p.payment.reference}. No real money was transferred.`,'success');
        renderStaffPortal();
      }catch(err){showMessage(err.message,'error');b.disabled=false;}
    });
  } catch(e) { workspace.innerHTML=`<section class="card inline-error">${escapeHtml(e.message)}</section>`; }
}

function staffScansTable(title, rows) {
  return `<section class="card data-card">
    <div class="section-head"><div><div class="eyebrow">ACTIVITY</div><h2>${title}</h2></div></div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date & Time</th><th>Pass / QR Code</th><th>Verification Status</th><th>Scan Fee</th></tr></thead><tbody>${rows.map(x => `<tr><td>${escapeHtml(dateTime(x.date))}</td><td><b>${escapeHtml(x.roll || '—')}</b></td><td>${resultBadge(x.result)}</td><td>₹${Number(x.amount || 30).toFixed(2)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No boarding scans recorded yet.</div>'}
  </section>`;
}
function renderStaffPortal() { return renderStaffPortalData(); }
function historyTable(title,rows){return `<section class="card data-card"><h2>${title}</h2>${rows.length?`<div class="table-wrap"><table><thead><tr><th>Date</th><th>Amount</th><th>Reference / detail</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${escapeHtml(dateTime(x.date))}</td><td>₹${Number(x.amount).toFixed(2)}</td><td>${escapeHtml(x.reference||'—')}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No saved records.</div>'}</section>`;}
async function renderRegistrationRequests() {
  workspace.innerHTML = '<section class="card data-card"><div class="section-head"><div><div class="eyebrow">ADMIN</div><h2>Registration requests</h2></div></div><div class="filters"><label>Search name or ID<input id="request-search" placeholder="Name, roll number or staff ID"></label><label>Status<select id="request-status"><option value="all">All requests</option><option>Pending</option><option>Approved</option><option>Rejected</option></select></label><label>Role<select id="request-role"><option value="all">All roles</option><option value="student">Student</option><option value="staff_passenger">Staff</option></select></label></div><div id="request-list">Loading…</div></section>';
  const load = async () => {
    const target = byId('request-list');
    try {
      const d = await api(`/api/admin/registration-requests?search=${encodeURIComponent(byId('request-search').value)}&status=${encodeURIComponent(byId('request-status').value)}&role=${encodeURIComponent(byId('request-role').value)}`);
      target.innerHTML = d.requests.length ? d.requests.map(r => {
        const matchingStops = (d.stops || []).filter(x => Number(x.route_id) === Number(r.preferred_route_id));
        const stopOptions = matchingStops.length ? matchingStops : (d.stops || []);
        const prefRoute = (d.routes || []).find(rt => Number(rt.id) === Number(r.preferred_route_id));
        const prefRouteName = r.route_name || (prefRoute ? prefRoute.route_name : ('Route #' + r.preferred_route_id));

        return `<article class="request-card" id="req-card-${r.id}">
          <div class="section-head">
            <div>
              <b>${escapeHtml(r.full_name)}</b>
              <div class="muted">${escapeHtml(r.role === 'student' ? 'Student' : 'Staff')} · ${escapeHtml(r.username)} · ${escapeHtml(r.department)}${r.year_of_study ? ` · Year ${r.year_of_study}` : ''}</div>
            </div>
            <span class="pill pill-${escapeHtml(String(r.status).toLowerCase())}">${escapeHtml(r.status)}</span>
          </div>
          <p>📞 ${escapeHtml(r.phone)} · 📍 ${escapeHtml(r.address)} · Preferred route: <b>${escapeHtml(prefRouteName)}</b></p>
          <p class="muted">Existing transport records: ${r.existing_records?.length ? r.existing_records.map(x => `${escapeHtml(x.id)} · ${escapeHtml(x.full_name)} · ${escapeHtml(x.department)}`).join('; ') : 'No matching existing record.'}</p>
          ${r.status === 'Pending' ? `
            <div class="decision-form" data-id="${r.id}">
              <label>Bus
                <select name="busId" id="bus-select-${r.id}">
                  <option value="">Assign bus</option>
                  ${(d.buses || []).map(x => `<option value="${x.id}">${escapeHtml(x.bus_name)} · ${escapeHtml(x.registration_no)}</option>`).join('')}
                </select>
              </label>
              <label>Stop on preferred route
                <select name="stopId" id="stop-select-${r.id}">
                  <option value="">Assign stop</option>
                  ${stopOptions.map(x => `<option value="${x.id}">${escapeHtml(x.stop_name)}${matchingStops.length ? '' : ' (' + ((d.routes || []).find(rt => rt.id === x.route_id)?.route_name || 'Route ' + x.route_id) + ')'}</option>`).join('')}
                </select>
              </label>
              <button type="button" class="button primary btn-approve" data-id="${r.id}">Approve</button>
              <label>Rejection reason
                <input name="reason" id="reject-reason-${r.id}" maxlength="500" placeholder="Required to reject">
              </label>
              <button type="button" class="button secondary btn-reject" data-id="${r.id}">Reject</button>
            </div>` : r.rejection_reason ? `<p class="error-text">Reason: ${escapeHtml(r.rejection_reason)}</p>` : ''}
        </article>`;
      }).join('') : '<div class="empty">No matching requests.</div>';

      // Approve handlers
      target.querySelectorAll('.btn-approve').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const busSelect = byId(`bus-select-${id}`);
          const stopSelect = byId(`stop-select-${id}`);
          const busId = Number(busSelect?.value);
          const stopId = Number(stopSelect?.value);
          if (!busId) {
            showMessage('Please assign a bus before approving.', 'error');
            busSelect?.focus();
            return;
          }
          if (!stopId) {
            showMessage('Please assign a stop before approving.', 'error');
            stopSelect?.focus();
            return;
          }
          btn.disabled = true;
          btn.textContent = 'Approving…';
          try {
            await api(`/api/admin/registration-requests/${id}/decision`, {
              method: 'POST',
              body: JSON.stringify({ status: 'Approved', busId, stopId })
            });
            showMessage('Registration request approved successfully! Passenger account created.', 'success');
            load();
          } catch (err) {
            showMessage(err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Approve';
          }
        });
      });

      // Reject handlers
      target.querySelectorAll('.btn-reject').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const reasonInput = byId(`reject-reason-${id}`);
          const reason = String(reasonInput?.value || '').trim();
          if (!reason) {
            showMessage('Please enter a rejection reason before rejecting.', 'error');
            reasonInput?.focus();
            return;
          }
          btn.disabled = true;
          btn.textContent = 'Rejecting…';
          try {
            await api(`/api/admin/registration-requests/${id}/decision`, {
              method: 'POST',
              body: JSON.stringify({ status: 'Rejected', reason })
            });
            showMessage('Registration request rejected.', 'success');
            load();
          } catch (err) {
            showMessage(err.message, 'error');
            btn.disabled = false;
            btn.textContent = 'Reject';
          }
        });
      });
    } catch (e) {
      target.innerHTML = `<p class="inline-error">${escapeHtml(e.message)}</p>`;
    }
  };

  byId('request-search').addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(load, 250);
  });
  byId('request-status').addEventListener('change', load);
  byId('request-role').addEventListener('change', load);
  load();
}
async function renderStudentData() {
  workspace.innerHTML='<section class="card">Loading your annual fee account…</section>';
  try {
    const [d, annData] = await Promise.all([
      api('/api/student/me'),
      api('/api/announcements').catch(() => ({ announcements: [] }))
    ]);
    const s=d.student,due=Number(s.amount_due||0);
    const bannerHtml = renderAnnouncementsBanner(annData?.announcements || []);
    workspace.innerHTML=`${bannerHtml}<section class="student-hero card"><div class="eyebrow">ANNUAL TRANSPORT FEE</div><h2>${escapeHtml(s.full_name)}</h2><section class="academic-details"><h3>Academic information</h3><div class="student-details"><div><span>Roll number</span><b>${escapeHtml(s.roll_number)}</b></div><div><span>Department</span><b>${escapeHtml(s.department)}</b></div><div><span>Year of study</span><b>${escapeHtml(s.year_of_study)}</b></div></div></section><div class="student-details"><div><span>Annual fee</span><b>₹${Number(s.annual_fee).toLocaleString('en-IN',{minimumFractionDigits:2})}</b></div><div><span>Paid</span><b>₹${Number(s.amount_paid).toLocaleString('en-IN',{minimumFractionDigits:2})}</b></div><div><span>Outstanding</span><b>₹${due.toLocaleString('en-IN',{minimumFractionDigits:2})}</b></div><div><span>Status</span><b>${escapeHtml(s.fee_status)}</b></div></div><form id="student-payment" class="payment-form"><label>Simulated payment (up to ₹${due.toFixed(2)})<input name="amount" type="number" min="0.01" max="${due}" step="0.01" required ${due<=0?'disabled':''}></label><button class="button primary" ${due<=0?'disabled':''}>Make simulated payment</button><small>Demonstration only. No real money is transferred.</small></form></section>${historyTable('Payment history',d.payments.map(x=>({date:x.created_at,amount:x.amount,reference:`${x.reference} · ${x.status}`})))}`;
    workspace.querySelector('.banner-view-announcements')?.addEventListener('click', () => {
      state.tab = 'announcements';
      byId('page-title').textContent = 'Announcements';
      drawTabs();
      renderTab();
    });
    byId('student-payment').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,b=f.querySelector('button');b.disabled=true;try{const p=await api('/api/student/payment',{method:'POST',body:JSON.stringify({amount:Number(f.amount.value),requestKey:crypto.randomUUID()})});showMessage(`Simulated payment recorded. Receipt: ${p.payment.reference}. No real money was transferred.`,'success');renderStudent();}catch(err){showMessage(err.message,'error');b.disabled=false;}});
  }catch(e){workspace.innerHTML=`<section class="card inline-error">${escapeHtml(e.message)}</section>`;}
}
function renderStudent() { return renderStudentData(); }
start();
