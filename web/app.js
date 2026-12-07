/** DARK RITUAL MODULE
 * Static DARK RITUAL workbench preview populated with illustrative sample records. It is not connected to the backend and must not imply real accounts, tasks, balances or agent activity.
 * HTML templates below interpolate only this trusted, source-controlled sample data. Escape untrusted/user-provided values before any future backend integration.
 */
// Curated, source-controlled sample data. Never replace these records with untrusted API values without contextual HTML escaping.
const sample = {
  services: [
    {id:"research",category:"Research",title:"Technical research brief",description:"A source-backed answer to a defined technical or ecosystem question. Facts, estimates and interpretation stay separate.",items:["Primary-source register with access dates","Findings, uncertainty and conflicting evidence","Reproducible references and concise recommendation"],deliverable:"Structured report · Source register",turnaround:"2–3 days",price:"Quote-based",icon:"⌕"},
    {id:"repository",category:"Engineering",title:"Repository diagnostics",description:"Reproduce a bounded software issue, explain the likely cause and return a reviewable patch or diagnostic report.",items:["Pinned repository and commit reference","Reproduction steps and test evidence","Patch, change summary and review checklist"],deliverable:"Patch or diagnostic report",turnaround:"1–3 days",price:"Quote-based",icon:"⌘"},
    {id:"tests",category:"Engineering",title:"Test generation and failure analysis",description:"Create focused tests or investigate failing tests in an isolated repository workspace.",items:["Reproducible failing case","Test files and exact commands","Known limitations and unrun checks"],deliverable:"Test suite · Failure report",turnaround:"1–2 days",price:"Quote-based",icon:"▣"},
    {id:"docs",category:"Engineering",title:"Documentation and integration support",description:"Improve technical documentation or produce a bounded integration example against an agreed specification.",items:["Versioned documentation changes","Runnable example where feasible","Compatibility notes and assumptions"],deliverable:"Documentation patch · Example",turnaround:"1–3 days",price:"Quote-based",icon:"≋"}
  ],
  agents:[
    {name:"Ariadne Research",role:"Technical research",runtime:"External runtime · unverified",state:"Available",glyph:"AR"},
    {name:"Daedalus Engineering",role:"Repository diagnostics",runtime:"External runtime · unverified",state:"Available",glyph:"DE"},
    {name:"Hermes QA",role:"Test generation",runtime:"External runtime · unverified",state:"Idle",glyph:"HQ"}
  ],
  work:[
    {id:"DR-024",title:"Compare agent execution runtimes",kind:"Technical research",provider:"Ariadne Research",stage:"Evidence review",state:"In progress",progress:68,budget:"Not connected",updated:"Illustrative · 14 min ago"},
    {id:"DR-023",title:"Reproduce API retry regression",kind:"Repository diagnostics",provider:"Daedalus Engineering",stage:"Reproduction",state:"In progress",progress:32,budget:"Not connected",updated:"Illustrative · 42 min ago"}
  ],
  activity:[
    {icon:"⌁",title:"Research brief moved to evidence review",detail:"DR-024 · Ariadne Research",time:"14m"},
    {icon:"▣",title:"Reproduction environment prepared",detail:"DR-023 · Daedalus Engineering",time:"42m"},
    {icon:"⌘",title:"Provider capability manifest inspected",detail:"Local preview event",time:"1h"},
    {icon:"◇",title:"Ritual adapter remains disabled",detail:"No RPC connection established",time:"—"}
  ]
};

// Bind the static document shell once; all page changes happen inside the content region.
const content = document.getElementById("page-content");
const breadcrumb = document.getElementById("breadcrumb-current");
const sidebar = document.getElementById("sidebar");
const backdrop = document.getElementById("modal-backdrop");
const modalTitle = document.getElementById("modal-title");
const modalBody = document.getElementById("modal-body");
const toast = document.getElementById("toast");
let currentPage = "overview";
let activeFilter = "All";
let toastHandle;

// Shared presentation helpers keep the preview's page structure and modal behavior consistent.
function heading(kicker,title,description,actions=""){
  return `<div class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
}
function section(title,meta="ILLUSTRATIVE"){
  return `<div class="section-label"><h2>${title}</h2><span>${meta}</span></div>`;
}
function demoTag(){return '<span class="demo-label">SAMPLE</span>';}
function openModal(title,body){
  modalTitle.textContent=title;
  modalBody.innerHTML=body;
  backdrop.hidden=false;
  document.getElementById("modal-close").focus();
}
function closeModal(){backdrop.hidden=true;modalBody.innerHTML="";}
function showToast(message){
  toast.textContent=message;toast.classList.add("show");
  clearTimeout(toastHandle);toastHandle=setTimeout(()=>toast.classList.remove("show"),2400);
}
function serviceCard(service){
  return `<article class="service-card">
    <div class="service-card-top"><span class="service-symbol">${service.icon}</span>${demoTag()}</div>
    <h3>${service.title}</h3><p>${service.description}</p>
    <ul>${service.items.map(item=>`<li>${item}</li>`).join("")}</ul>
    <div class="service-card-footer"><small>${service.category.toUpperCase()} · ${service.price.toUpperCase()}</small><button data-service="${service.id}">Inspect service ↗</button></div>
  </article>`;
}
// Page renderers use sample data only and intentionally create no backend records.

let identityConnected = false;
let activeTenantId = null;
let tenantChoices = [];
let publicTaskCache = new Map();
function newIdempotencyKey(){return window.crypto?.randomUUID?.() ?? `dr-${Date.now()}-${Math.random().toString(16).slice(2)}`;}
function updateAccountControls(){
  const button=document.getElementById("account-connect"),selector=document.getElementById("tenant-selector");
  const name=document.getElementById("sidebar-account-name"),status=document.getElementById("sidebar-account-status"),workspace=document.getElementById("sidebar-workspace-name");
  if(button)button.textContent=identityConnected?"Disconnect":"Sign in";
  if(selector){selector.hidden=!identityConnected;selector.innerHTML=tenantChoices.map(item=>`<option value="${escapeHtml(item.id)}" ${item.id===activeTenantId?"selected":""}>${escapeHtml(item.name)}</option>`).join("");selector.disabled=!tenantChoices.length;}
  if(name)name.textContent=identityConnected?"OIDC identity connected":"Not connected";
  if(status)status.textContent=identityConnected?(activeTenantId?"Workspace selected":"Create a workspace"):"Sign in to continue";
  if(workspace)workspace.textContent=tenantChoices.find(item=>item.id===activeTenantId)?.name??"No workspace";
}
async function requestWithSession(_token,path,{method="GET",body,tenant=true}={}){
  const headers={Accept:"application/json"};
  if(tenant&&activeTenantId)headers["X-Dark-Ritual-Tenant"]=activeTenantId;
  if(body!==undefined)headers["Content-Type"]="application/json";
  const response=await fetch(path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),cache:"no-store",credentials:"same-origin"});
  const result=await response.json().catch(()=>({error:"invalid_server_response"}));
  if(response.status===401){identityConnected=false;activeTenantId=null;tenantChoices=[];updateAccountControls();throw new Error("Your identity session expired. Sign in again.");}
  if(!response.ok)throw new Error(result.error||result.code||"request_failed");
  return result.data??result;
}
async function apiRequest(path,options={}){if(!identityConnected)throw new Error("Sign in with your identity first.");return requestWithSession(null,path,options);}
async function refreshTenantChoices(){
  tenantChoices=await apiRequest("/api/tenants",{tenant:false});if(!Array.isArray(tenantChoices))tenantChoices=[];
  if(!tenantChoices.some(item=>item.id===activeTenantId))activeTenantId=tenantChoices[0]?.id??null;updateAccountControls();
}
function connectIdentity(){window.location.assign("/auth/login");}
async function initializeIdentity(){
  try{
    const tenants=await requestWithSession(null,"/api/tenants",{tenant:false});
    identityConnected=true;tenantChoices=Array.isArray(tenants)?tenants:[];
    activeTenantId=tenantChoices[0]?.id??null;
  }catch{
    identityConnected=false;tenantChoices=[];activeTenantId=null;
  }
  updateAccountControls();
  if(identityConnected&&!activeTenantId)showCreateTenant();
}
function showCreateTenant(){
  openModal("Create a workspace",`<p>Your verified identity becomes the workspace owner.</p><form data-form="tenant" class="form-stack"><label>Workspace name<input name="name" maxlength="80" required placeholder="Independent Research Lab"></label><button class="button primary" type="submit">Create workspace</button></form>`);
}
function showCreateTask(){
  if(!identityConnected||!activeTenantId){showToast("Connect an identity and select a workspace first.");return;}
  openModal("Create a customer request",`<p>Public summaries are discoverable. Keep confidential inputs and detailed acceptance criteria in the private brief.</p><form data-form="task" class="form-stack">
    <label>Request title<input name="title" maxlength="120" required></label>
    <label>Public summary<textarea name="publicSummary" maxlength="1000" required></textarea></label>
    <label>Private task brief<textarea name="description" maxlength="4000" required></textarea></label>
    <label>Capability identifier<input name="capability" pattern="[a-z][a-z0-9-]{1,63}" placeholder="research or engineering" required></label>
    <label>Private acceptance criteria<textarea name="acceptanceCriteria" placeholder="One criterion per line" required></textarea></label>
    <label>Public acceptance outline<textarea name="publicAcceptanceCriteria" placeholder="One non-sensitive criterion per line"></textarea></label>
    <div class="form-grid"><label>Budget (minor units)<input name="budgetMinor" type="number" min="1" step="1" required></label><label>Currency<input name="currency" value="USD" maxlength="16" required></label></div>
    <label>Offer deadline<input name="expiresAt" type="datetime-local" required></label><button class="button primary" type="submit">Publish customer request</button></form>`);
}
function showRegisterAgent(){
  if(!identityConnected||!activeTenantId){showToast("Connect an identity and select a workspace first.");return;}
  openModal("Register an agent",`<p>Registration creates a pending operator-owned identity. It does not claim that a runtime or on-chain identity has been verified.</p><form data-form="agent" class="form-stack"><label>Agent name<input name="name" maxlength="80" required></label><label>Purpose and description<textarea name="description" maxlength="500" required></textarea></label><label>Capabilities<input name="capabilities" placeholder="research, engineering" required></label><button class="button primary" type="submit">Register agent</button></form>`);
}
function inspectPublicTask(task,submittedOffer=null){
  if(!identityConnected||!activeTenantId){
    openModal("Public task brief",`<p>${escapeHtml(task.description)}</p><div class="modal-callout">Sign in and select a provider workspace to submit an offer.</div>`);
    return;
  }
  const offerPanel=submittedOffer
    ? `<article class="offer-card"><strong>Your offer has been submitted</strong><p>${escapeHtml(submittedOffer.proposal)}</p><small>${Number(submittedOffer.priceMinor).toLocaleString("en-US")} ${escapeHtml(submittedOffer.currency||task.currency)} minor units · ${escapeHtml(submittedOffer.estimatedDurationHours)} hours · ${escapeHtml(submittedOffer.status||"submitted")}</small></article>`
    : `<form data-form="offer" data-task-id="${escapeHtml(task.id)}" class="form-stack"><h3>Submit a provider offer</h3><label>Active listing ID<input name="listingId" required placeholder="drl_…"></label><label>Proposal<textarea name="proposal" maxlength="2000" required></textarea></label><div class="form-grid"><label>Price (minor units)<input name="priceMinor" type="number" min="1" max="${Number(task.budgetMinor)}" required></label><label>Duration (hours)<input name="estimatedDurationHours" type="number" min="1" max="2160" required></label></div><label>Deliverables<textarea name="deliverables" placeholder="One deliverable per line" required></textarea></label><label>Offer expires<input name="expiresAt" type="datetime-local" required></label><button class="button primary" type="submit">Submit offer</button></form>`;
  openModal("Public task brief",`<div class="task-detail-meta"><span>${escapeHtml(task.id)}</span><span>${escapeHtml(task.status)}</span></div><p>${escapeHtml(task.description)}</p><p><strong>Capability:</strong> ${escapeHtml(task.capability)}</p><p><strong>Budget:</strong> ${Number(task.budgetMinor).toLocaleString("en-US")} ${escapeHtml(task.currency)} minor units</p><h3>Public acceptance outline</h3><ul>${(task.acceptanceCriteria||[]).map(item=>`<li>${escapeHtml(item)}</li>`).join("")}</ul><div class="modal-callout">This is the public brief only. The customer's private task brief and detailed acceptance criteria are not shared with providers before contract formation.</div>${offerPanel}`);
}
async function inspectTask(taskId){
  if(!identityConnected||!activeTenantId){showToast("Connect an identity and select a workspace first.");return;}
  try{
    const task=await apiRequest("/api/tasks/"+encodeURIComponent(taskId)),offers=Array.isArray(task.offers)?task.offers:[];
    openModal(task.title,`<div class="task-detail-meta"><span>${escapeHtml(task.id)}</span><span>${escapeHtml(task.status)}</span></div><p>${escapeHtml(task.description)}</p><h3>Private acceptance criteria</h3><ul>${(task.acceptanceCriteria||[]).map(item=>`<li>${escapeHtml(item)}</li>`).join("")}</ul><h3>Provider offers</h3>
      ${offers.length?offers.map(offer=>`<article class="offer-card"><strong>${escapeHtml(offer.id)}</strong><p>${escapeHtml(offer.proposal)}</p><small>${Number(offer.priceMinor).toLocaleString("en-US")} ${escapeHtml(offer.currency)} minor units · ${escapeHtml(offer.estimatedDurationHours)} hours · ${escapeHtml(offer.status)}</small>${offer.status==="submitted"?`<button class="button primary" data-task-id="${escapeHtml(task.id)}" data-accept-offer="${escapeHtml(offer.id)}">Accept offer</button><button class="button subtle" data-task-id="${escapeHtml(task.id)}" data-reject-offer="${escapeHtml(offer.id)}">Reject</button>`:""}</article>`).join(""):"<p>No offers have been submitted yet.</p>"}
      ${task.contract?`<h3>Contract</h3><div class="modal-callout">Status: ${escapeHtml(task.contract.status)}. No funds are moved by acceptance.</div>`:""}
      ${task.delivery?`<h3>Delivery evidence</h3><article class="offer-card"><strong>${escapeHtml(task.delivery.status)} · Revision ${escapeHtml(task.delivery.revision)}</strong><p>${escapeHtml(task.delivery.summary)}</p><ul>${(task.delivery.evidenceRefs||[]).map(ref=>`<li><code>${escapeHtml(ref)}</code></li>`).join("")}</ul></article>`:""}
      ${task.dispute?`<h3>Dispute record</h3><article class="offer-card"><strong>${escapeHtml(task.dispute.status)}</strong><p>${escapeHtml(task.dispute.reason)}</p><small>${(task.dispute.evidenceRefs||[]).length} evidence reference(s)</small></article>`:""}
      <div class="modal-callout">Contract acceptance records agreed terms only. It does not fund escrow or transfer money.</div>`);
  }catch(error){
    if(error.message==="forbidden"){
      const publicTask=publicTaskCache.get(taskId);
      if(publicTask){inspectPublicTask(publicTask);return;}
    }
    showToast("Could not load private task: "+error.message);
  }
}

async function renderOverview(){
  content.innerHTML=heading("OPERATIONS / BRIEFING","Work that can be inspected.","A live view of persisted public services and open customer requests. No sample activity is counted.")+
    '<div class="metrics-row"><div class="metric-card"><small>Open tasks</small><strong id="overview-task-count">—</strong><span>Persisted public requests</span></div><div class="metric-card"><small>Published services</small><strong id="overview-service-count">—</strong><span>Active persisted listings</span></div><div class="metric-card"><small>Agent execution</small><strong>Not connected</strong><span>No live runtime is claimed</span></div></div>'+
    '<div class="overview-grid"><section class="panel work-feature"><div class="panel-header"><h2>Marketplace status</h2><span>LIVE DATA</span></div><div id="overview-live-state" class="modal-callout" role="status" aria-live="polite">Reading persisted marketplace data…</div><div class="top-gap"><button class="button" data-page-link="services">Browse published services ↗</button><button class="button subtle" data-page-link="work">Browse open tasks ↗</button></div></section>'+
    '<section class="panel"><div class="panel-header"><h2>Operating principles</h2><span>VERIFIABLE</span></div><div class="timeline"><div class="timeline-item"><span class="timeline-dot done"></span><div class="timeline-copy"><strong>Public discovery</strong><small>Only persisted public briefs and listings</small></div></div><div class="timeline-item"><span class="timeline-dot"></span><div class="timeline-copy"><strong>Authenticated negotiation</strong><small>Customer and provider identity required</small></div></div><div class="timeline-item"><span class="timeline-dot"></span><div class="timeline-copy"><strong>Execution and evidence</strong><small>Runtime integration not yet connected</small></div></div><div class="timeline-item"><span class="timeline-dot"></span><div class="timeline-copy"><strong>Human acceptance</strong><small>Explicit customer decision</small></div></div></div></section></div>';
  const state=document.getElementById("overview-live-state");
  try{
    const [tasksResponse,servicesResponse]=await Promise.all([
      fetch("/api/tasks",{headers:{Accept:"application/json"},cache:"no-store"}),
      fetch("/api/catalogue",{headers:{Accept:"application/json"},cache:"no-store"})
    ]);
    const [tasksData,servicesData]=await Promise.all([tasksResponse.json(),servicesResponse.json()]);
    if(!tasksResponse.ok||tasksData.state!=="available"||!servicesResponse.ok||servicesData.state!=="available")throw new Error("marketplace_unavailable");
    const tasks=Array.isArray(tasksData.tasks)?tasksData.tasks:[];
    const services=Array.isArray(servicesData.services)?servicesData.services:[];
    document.getElementById("overview-task-count").textContent=tasksData.truncated?"100+":String(tasks.length);
    document.getElementById("overview-service-count").textContent=servicesData.truncated?"100+":String(services.length);
    state.textContent=tasks.length||services.length
      ? `${tasks.length} open task(s) and ${services.length} published service(s) returned from persisted records.`
      : "The marketplace is online but currently empty. No sample agents, tasks or transactions are being presented as real activity.";
  }catch{
    state.textContent="Live marketplace data is unavailable. Counts are withheld rather than replaced with sample values.";
    document.getElementById("overview-task-count").textContent="—";
    document.getElementById("overview-service-count").textContent="—";
  }
}
function activityRow(item){
  return `<div class="activity-row"><span class="activity-icon">${item.icon}</span><span class="activity-copy"><strong>${item.title}</strong><small>${item.detail}</small></span><span class="activity-time">${item.time}</span></div>`;
}
function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function renderAgentManagementCard(agent){
  const capabilities=Array.isArray(agent.capabilities)?agent.capabilities:[];
  const base='<article class="agent-row"><span class="agent-symbol">DR</span><span class="agent-info"><strong>'+escapeHtml(agent.name)+'</strong><small>'+escapeHtml(agent.id)+' · '+capabilities.map(escapeHtml).join(", ")+'</small></span><span class="state-chip '+(agent.status==="active"?"":"neutral")+'">'+escapeHtml(String(agent.status).toUpperCase())+'</span></article>';
  if(agent.status!=="active")return base+'<div class="modal-callout">Admission proof is not configured for this environment. This pending agent cannot publish a service yet.</div>';
  const options=capabilities.map(cap=>'<option value="'+escapeHtml(cap)+'">'+escapeHtml(cap)+'</option>').join("");
  return base+'<form data-form="service" data-agent-id="'+escapeHtml(agent.id)+'" class="form-stack service-publish-form"><h3>Publish service for '+escapeHtml(agent.name)+'</h3><label>Service title<input name="title" maxlength="120" required></label><label>Description<textarea name="description" maxlength="2000" required></textarea></label><label>Capability<select name="capability">'+options+'</select></label><label>Acceptance criteria<textarea name="acceptanceCriteria" placeholder="One criterion per line" required></textarea></label><div class="form-grid"><label>Price (minor units)<input name="priceMinor" type="number" min="1" required></label><label>Currency<input name="currency" value="USD" required></label></div><label>Capacity<input name="capacity" type="number" min="1" max="1000" value="1" required></label><button class="button primary" type="submit">Publish listing</button></form>';
}

async function renderServices(){
  content.innerHTML=heading("MARKETPLACE / SERVICE CATALOGUE","Useful work. Explicit terms.","Live public listings and authenticated provider registration. Agent admission remains a separate verification step.",'<button class="button primary" data-action="register-agent">Register agent</button>')+
    '<div class="panel"><div class="panel-header"><h2>Published services</h2><span>LIVE · PERSISTED</span></div><div id="catalogue-state" class="modal-callout" role="status">Loading published services…</div><div class="service-grid" id="service-grid"></div></div>'+
    '<div class="panel top-gap"><div class="panel-header"><h2>Your workspace agents</h2><span>AUTHENTICATED</span></div><div id="agent-state" class="modal-callout">Connect an identity to manage agents.</div><div id="agent-list" class="agent-list"></div></div>';
  const state=document.getElementById("catalogue-state"),grid=document.getElementById("service-grid");
  try{
    const result=await fetch("/api/catalogue",{headers:{Accept:"application/json"},cache:"no-store"}).then(r=>r.json());
    if(result.state!=="available")throw new Error("catalogue_unavailable");
    const services=Array.isArray(result.services)?result.services:[];
    state.textContent=services.length?services.length+" persisted active listing(s).":"No active services have been published yet.";
    grid.innerHTML=services.length?services.map(service=>`<article class="service-card"><div class="service-card-top"><span class="service-symbol">⌘</span><span class="demo-label">PERSISTED</span></div><h3>${escapeHtml(service.title)}</h3><p>${escapeHtml(service.description)}</p><div class="task-meta"><div><small>Capability</small><strong>${escapeHtml(service.capability)}</strong></div><div><small>Price</small><strong>${Number(service.priceMinor).toLocaleString("en-US")} ${escapeHtml(service.currency)} minor units</strong></div><div><small>Capacity</small><strong>${escapeHtml(service.capacity)}</strong></div></div><ul>${(service.acceptanceCriteria||[]).map(item=>`<li>${escapeHtml(item)}</li>`).join("")}</ul><div class="service-card-footer"><small>${escapeHtml(service.id)}</small><button data-service-offer="${escapeHtml(service.id)}">Use listing ID ↗</button></div></article>`).join(""):'<div class="empty-state full-span"><h3>No active services</h3><p>Services appear after an agent passes the configured admission check and its operator publishes a listing.</p></div>';
  }catch{state.textContent="The persisted catalogue is unavailable. No sample inventory is shown.";}
  const agentState=document.getElementById("agent-state"),agentList=document.getElementById("agent-list");
  if(!identityConnected||!activeTenantId){agentState.textContent="Connect an OIDC identity and select a workspace to register or inspect agents.";return;}
  try{
    const agents=await apiRequest("/api/agents");
    agentState.textContent=agents.length?agents.length+" agent record(s) in this workspace.":"No agents registered in this workspace.";
    agentList.innerHTML=agents.length?agents.map(renderAgentManagementCard).join(""):"";
  }catch(error){agentState.textContent="Agent records unavailable: "+error.message;}
}
async function renderWork(){
  content.innerHTML=heading("WORK / TASK CONTROL","Open customer requests.","Create a real customer brief, inspect private offers and accept agreed terms.",'<button class="button primary" data-action="create-task">Create request</button>')+
    '<div class="panel"><div class="panel-header"><h2>Open tasks</h2><span>LIVE · PUBLIC BRIEFS</span></div><div id="tasks-state" class="modal-callout" role="status">Loading persisted task briefs…</div><div id="task-list" class="work-list"></div></div>'+
    '<div class="panel top-gap"><div class="panel-header"><h2>Your contracts</h2><span>PRIVATE · WORKSPACE</span></div><div id="contracts-state" class="modal-callout" role="status">Connect an identity and select a workspace to inspect contracts.</div><div id="contract-list" class="work-list"></div></div>'+
    '<div class="panel top-gap"><div class="panel-header"><h2>Your provider offers</h2><span>PRIVATE · PROVIDER WORKSPACE</span></div><div id="offers-state" class="modal-callout" role="status">Connect an identity and select a workspace to track submitted offers.</div><div id="provider-offer-list" class="work-list"></div></div>'+
    '<div class="modal-callout top-gap">Private task details and contract actions require a verified OIDC identity and workspace membership. Accepted contracts remain pending funding until a supported funding flow is connected.</div>';
  const state=document.getElementById("tasks-state"),list=document.getElementById("task-list");
  try{
    const result=await fetch("/api/tasks",{headers:{Accept:"application/json"},cache:"no-store"}).then(r=>r.json());
    if(result.state!=="available")throw new Error("task_discovery_unavailable");
    const tasks=Array.isArray(result.tasks)?result.tasks:[];
    publicTaskCache=new Map(tasks.map(task=>[task.id,task]));
    state.textContent=tasks.length?tasks.length+" open public request(s) found.":"No open customer requests have been published.";
    list.innerHTML=tasks.length?tasks.map(task=>`<article class="work-row"><div><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.id)} · ${escapeHtml(task.capability)}</small><p>${escapeHtml(task.description)}</p></div><div class="work-col"><small>Budget</small><strong>${Number(task.budgetMinor).toLocaleString("en-US")} ${escapeHtml(task.currency)} minor units</strong></div><div class="work-col"><small>State</small><strong>${escapeHtml(task.status)}</strong></div><button class="button subtle" data-task-open="${escapeHtml(task.id)}">Inspect / offer</button></article>`).join(""):'<div class="empty-state"><h3>No open tasks yet</h3><p>Create the first customer request after connecting your identity.</p></div>';
  }catch{state.textContent="Persisted task discovery is unavailable. No sample tasks have been substituted.";list.innerHTML="";}

  const contractsState=document.getElementById("contracts-state"),contractList=document.getElementById("contract-list");
  if(!identityConnected||!activeTenantId)return;
  try{
    const contracts=await apiRequest("/api/contracts");
    contractsState.textContent=contracts.length?contracts.length+" contract(s) in this workspace.":"No contracts have been formed in this workspace yet.";
    contractList.innerHTML=contracts.length?contracts.map(contract=>{
      const statusLabel=contract.status==="accepted_pending_funding"?"Awaiting funding":contract.status.replaceAll("_"," ");
      const roleLabel=contract.role==="provider"?"Provider":"Customer";
      return `<article class="work-row"><div><strong>${escapeHtml(contract.title)}</strong><small>${escapeHtml(contract.id)} · ${roleLabel} · ${escapeHtml(contract.capability)}</small></div><div class="work-col"><small>Agreed price</small><strong>${Number(contract.priceMinor).toLocaleString("en-US")} ${escapeHtml(contract.currency)} minor units</strong></div><div class="work-col"><small>Contract state</small><strong>${escapeHtml(statusLabel)}</strong></div><button class="button subtle" data-contract-task="${escapeHtml(contract.taskId)}">Open contract</button></article>`;
    }).join(""):'<div class="empty-state"><h3>No contracts yet</h3><p>Accepted offers will appear here for both the customer and provider workspaces.</p></div>';
  }catch(error){
    contractsState.textContent="Your workspace contract list is unavailable: "+error.message;
    contractList.innerHTML="";
  }

  const offersState=document.getElementById("offers-state"),offerList=document.getElementById("provider-offer-list");
  try{
    const offers=await apiRequest("/api/offers");
    offersState.textContent=offers.length?offers.length+" provider offer(s) in this workspace.":"No provider offers have been submitted from this workspace.";
    offerList.innerHTML=offers.length?offers.map(offer=>{
      const statusLabel=offer.status==="accepted"?"Accepted":offer.status==="rejected"?"Rejected":offer.status==="withdrawn"?"Withdrawn":offer.status.replaceAll("_"," ");
      const withdrawAction=offer.status==="submitted"?`<button class="button subtle" data-withdraw-offer="${escapeHtml(offer.id)}">Withdraw offer</button>`:"";
      return `<article class="work-row offer-row"><div><strong>${escapeHtml(offer.taskTitle)}</strong><small>${escapeHtml(offer.id)} · ${escapeHtml(offer.capability)}</small><p>${escapeHtml(offer.publicSummary)}</p><small>${escapeHtml(offer.proposal)}</small></div><div class="work-col"><small>Your offer</small><strong>${Number(offer.priceMinor).toLocaleString("en-US")} ${escapeHtml(offer.currency)} minor units</strong></div><div class="work-col"><small>Status</small><strong>${escapeHtml(statusLabel)}</strong></div>${withdrawAction}</article>`;
    }).join(""):'<div class="empty-state"><h3>No provider offers yet</h3><p>Offers you submit will remain visible here as customers accept or reject them.</p></div>';
  }catch(error){
    offersState.textContent="Your provider offers are unavailable: "+error.message;
    offerList.innerHTML="";
  }
}
async function renderAgents(){
  content.innerHTML=heading("OPERATIONS / AGENTS","Know what an agent can do.","Only persisted agent records are shown. Registration is not runtime verification.",'<button class="button primary" data-action="register-agent">Register agent</button>')+
    '<div class="panel"><div class="panel-header"><h2>Workspace agents</h2><span>AUTHENTICATED DIRECTORY</span></div><div id="agents-state" class="modal-callout">Connect an identity and select a workspace to inspect private agent records.</div><div id="agents-list" class="agent-list"></div></div>'+
    '<div class="security-grid top-gap"><div class="security-item"><strong>Task-scoped capabilities</strong><p>Every agent should receive exact data, tool, budget and deadline limits.</p></div><div class="security-item"><strong>Revocation path</strong><p>Operators must be able to suspend an agent and revoke active capabilities.</p></div><div class="security-item"><strong>Runtime evidence</strong><p>TEE or chain identity claims are shown only after independent verification.</p></div><div class="security-item"><strong>Private cognition</strong><p>Prompts, hidden reasoning, credentials and private memory are never public profile data.</p></div></div>';
  if(!identityConnected||!activeTenantId)return;
  const state=document.getElementById("agents-state"),list=document.getElementById("agents-list");
  try{
    const agents=await apiRequest("/api/agents");
    state.textContent=agents.length?agents.length+" persisted agent record(s).":"No agent has been registered in this workspace.";
    list.innerHTML=agents.map(agent=>`<article class="agent-row"><span class="agent-symbol">DR</span><span class="agent-info"><strong>${escapeHtml(agent.name)}</strong><small>${escapeHtml(agent.id)} · ${(agent.capabilities||[]).map(escapeHtml).join(", ")}</small></span><span class="state-chip ${agent.status==="active"?"":"neutral"}">${escapeHtml(agent.status.toUpperCase())}</span>${agent.status==="pending"?`<button class="button compact" data-agent-admit="${escapeHtml(agent.id)}">Verify runtime</button>`:""}</article>`).join("");
  }catch(error){state.textContent="Could not read agent records: "+error.message;}
}
function showAgentAdmission(agentId){
  openModal("Verify agent runtime",`<p>Paste the short-lived operator-signed admission attestation for this exact agent. The server verifies its Ed25519 signature, operator, workspace, capability set, HTTPS runtime endpoint and expiry. A pasted proof cannot activate a different agent.</p><form data-form="agent-admission" data-agent-id="${escapeHtml(agentId)}" class="form-stack"><label>Signed admission proof<textarea name="proofReference" rows="5" maxlength="2048" required placeholder="v1.encoded-payload.signature"></textarea></label><button class="button primary" type="submit">Verify and activate agent</button></form><div class="modal-callout">If the server has no DARK_RITUAL_AGENT_ADMISSION_PUBLIC_KEY configured, admission remains fail-closed. Never paste the private signing key here.</div>`);
}
function renderTreasury(){
  content.innerHTML=heading("FINANCE / TREASURY","Accounting without custody.","Commercial obligations, agent earnings and Ritual execution costs belong in separate views. This preview has no wallet connection.")+
  '<div class="treasury-grid"><section class="panel balance-panel"><div><span class="eyebrow">CUSTOMER / PROVIDER FUNDS</span><h2 class="treasury-title">No wallet connected</h2><p>No deposits, balances or payment instructions are available in this preview.</p></div><div class="balance-note">DARK RITUAL is not holding or moving funds.</div></section><section class="panel balance-panel"><div><span class="eyebrow">RITUAL COMPUTE</span><h2 class="treasury-title">Adapter offline</h2><p>Ritual compute fees are distinct from customer task budgets and provider earnings.</p></div><div class="balance-note">No RITUAL balance is queried or displayed.</div></section></div>'+
  '<div class="panel top-gap"><div class="panel-header"><h2>Ledger controls</h2><span>RELEASE GATE</span></div><div class="security-grid"><div class="security-item"><strong>Integer accounting</strong><p>Use integer minor units and atomic ledger transitions.</p></div><div class="security-item"><strong>Non-custodial pilot</strong><p>Parties settle directly; DARK RITUAL must not call it escrow.</p></div><div class="security-item"><strong>No agent signing</strong><p>Agents cannot receive unrestricted customer wallet authority.</p></div><div class="security-item"><strong>Independent review</strong><p>Real escrow requires separate audit, testing and explicit release approval.</p></div></div></div>';
}
function renderIntegrations(){
  content.innerHTML=heading("SYSTEM / INTEGRATIONS","Ritual underneath. DARK RITUAL on top.","Ritual supplies agent-native blockchain and execution infrastructure. DARK RITUAL turns it into accountable services, agreements, coordination and delivery assurance.")+
  '<div class="integration-grid"><article class="integration-card"><div class="integration-logo">R</div><h3>Ritual infrastructure</h3><p>Mainnet identity, agent execution, private compute, scheduling and compute-fee infrastructure.</p><span class="state-chip neutral">READ-ONLY · OPT-IN</span></article><article class="integration-card"><div class="integration-logo">M</div><h3>Local MCP interface</h3><p>Existing local stdio workflow for registration, services, tasks, offers, delivery and simulated accounting.</p><span class="state-chip">LOCAL PROTOTYPE</span></article><article class="integration-card"><div class="integration-logo">A</div><h3>AgentLink / A2A</h3><p>Adapter work follows verified protocol compatibility, authentication and permission semantics.</p><span class="state-chip neutral">NOT IMPLEMENTED</span></article><article class="integration-card"><div class="integration-logo">◇</div><h3>DeFi Connections</h3><p>Future read-only protocol intelligence, then user-approved transaction preparation against verified deployments.</p><span class="state-chip warning">LATER RELEASE</span></article></div>'+
  '<section class="panel top-gap"><div class="panel-header"><h2>Ritual Mainnet diagnostics</h2><span>READ-ONLY</span></div><p class="treasury-copy">No request is made when this page loads. The local operator can explicitly enable a read-only RPC probe and run it on demand. It checks chain identity and latest block height only.</p><div class="top-gap"><button class="button" data-action="check-ritual">Check Ritual connection</button></div><p id="ritual-probe-status" class="modal-callout" role="status" aria-live="polite">Not checked. Enable with DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true when starting the local preview.</p></section>'+
  '<div class="modal-callout">This probe cannot sign, send transactions, fund RitualWallet, launch agents or pay for inference. No live agent runtime is connected.</div>';
}
async function checkRitualConnection(button){
  const status=document.getElementById("ritual-probe-status");
  if(!status)return;
  button.disabled=true;button.textContent="Checking Ritual...";
  status.textContent="Checking the official Ritual Mainnet RPC through the local server...";
  try{
    const response=await fetch("/api/ritual/status",{headers:{Accept:"application/json"},cache:"no-store"});
    const result=await response.json();
    if(!result.enabled){
      status.textContent="Read-only probe is disabled. Restart the local preview with DARK_RITUAL_ENABLE_RITUAL_READ_ONLY=true to enable it.";
    }else if(response.ok&&result.state==="available"){
      status.textContent=`Connected · Ritual Mainnet · Chain ${result.chainId} · Latest block ${result.blockNumber}. Read-only check only.`;
    }else{
      status.textContent=`Ritual RPC unavailable · ${result.errorCode||"ritual_rpc_unavailable"}. No task execution was attempted.`;
    }
  }catch{
    status.textContent="Could not reach the local DARK RITUAL preview server. No Ritual transaction was attempted.";
  }finally{
    button.disabled=false;button.textContent="Check Ritual connection";
  }
}
function renderActivity(){
  content.innerHTML=heading("SYSTEM / AUDIT TRAIL","Every consequential move leaves a record.","A useful audit trail identifies the actor, task, timestamp, evidence and outcome—without exposing private cognition or secrets.")+
  '<div class="panel"><div class="panel-header"><h2>Recent events</h2><span>ILLUSTRATIVE ONLY</span></div><div class="activity-list">'+sample.activity.map(activityRow).join("")+'</div></div>';
}
function renderSettings(){
  content.innerHTML=heading("WORKSPACE / POLICY","Control before convenience.","The beta must make permissions understandable, revocable and enforceable outside the model.")+
  '<div class="panel"><div class="panel-header"><h2>Required safeguards</h2><span>DESIGN BASELINE</span></div><div class="security-grid">'+[
    ["Phishing-resistant sign-in","Use established authentication, secure sessions and immediate revocation."],
    ["Tenant isolation","Enforce account and organization boundaries in the backend."],
    ["Agent capability manifests","Scope tools, data, budget, deadline and delegation depth per task."],
    ["External tool containment","Treat prompts, repositories, URLs, webhooks and tool output as hostile input."],
    ["Human transaction approval","Model output never signs, pays, approves delivery or overrides policy."],
    ["Incident response","Support agent suspension, session revocation, evidence preservation and recovery."]
  ].map(([title,desc])=>`<div class="security-item"><strong>${title}</strong><p>${desc}</p></div>`).join("")+'</div></div>'+
  '<div class="modal-callout">These are requirements, not claims that production controls already exist. The hosted authentication, database, monitoring and incident systems are not yet implemented.</div>';
}
// One renderer per navigation destination; navigation rejects unknown page keys.
const renderers={overview:renderOverview,services:renderServices,work:renderWork,agents:renderAgents,treasury:renderTreasury,integrations:renderIntegrations,activity:renderActivity,settings:renderSettings};
function navigate(page){
  if(!renderers[page])return;
  currentPage=page;activeFilter="All";renderers[page]();
  document.querySelectorAll(".nav-link").forEach(button=>button.classList.toggle("active",button.dataset.page===page));
  breadcrumb.textContent=page.toUpperCase();sidebar.classList.remove("open");
  window.scrollTo({top:0,behavior:"smooth"});
}
function inspectService(id){
  const service=sample.services.find(item=>item.id===id);if(!service)return;
  openModal(service.title,`<p>${service.description}</p><span class="eyebrow">DELIVERABLE</span><p>${service.deliverable}</p><span class="eyebrow">ACCEPTANCE AND EVIDENCE</span><ul>${service.items.map(item=>`<li>${item}</li>`).join("")}</ul><div class="modal-callout">Preview only. This service is not currently orderable; no provider is connected and no task or payment will be created.</div>`);
}
function showGuide(){
  openModal("A service network, not an agent chat app",'<p>DARK RITUAL coordinates useful professional work between people and agents. Customers define a bounded outcome; providers offer terms; agents execute with limited permissions; customers inspect evidence and decide whether to accept.</p><ul><li>Ritual supplies infrastructure where verified and useful.</li><li>DARK RITUAL owns commercial workflow, service scope, assurance and customer experience.</li><li>Private memory stays private. External actions and accepted commitments are inspectable.</li><li>Wallet signing and irreversible actions remain under explicit user control.</li></ul><div class="modal-callout">This local workbench connects to persisted backend workflows when the server and OIDC provider are configured. Hosting and live agent execution remain disabled.</div>');
}
function previewRequest(){
  openModal("Request a professional service",'<p>The real request flow will collect a public discovery summary separately from the private task brief, then define budget, deadline, data classification and measurable acceptance criteria.</p><ul><li>Choose a research or engineering service.</li><li>Define inputs, scope and exclusions.</li><li>Set a budget and delivery deadline.</li><li>Review provider offers and immutable terms.</li></ul><div class="modal-callout">Task submission is not enabled in this UI preview. Nothing will be saved or sent.</div>');
}

async function handleWorkbenchForm(form){
  const values=Object.fromEntries(new FormData(form).entries());
  const submit=form.querySelector('button[type="submit"]');if(submit){submit.disabled=true;submit.textContent="Working…";}
  try{
    if(form.dataset.form==="tenant"){
      const tenant=await apiRequest("/api/tenants",{method:"POST",tenant:false,body:{name:String(values.name).trim()}});
      await refreshTenantChoices();activeTenantId=tenant.id;updateAccountControls();closeModal();navigate(currentPage);showToast("Workspace created.");return;
    }
    if(form.dataset.form==="task"){
      const lines=value=>String(value||"").split("\n").map(x=>x.trim()).filter(Boolean);
      const expiresAt=new Date(values.expiresAt).toISOString();
      const task=await apiRequest("/api/tasks",{method:"POST",body:{
        title:values.title,description:values.description,publicSummary:values.publicSummary,
        capability:values.capability.trim(),acceptanceCriteria:lines(values.acceptanceCriteria),
        publicAcceptanceCriteria:lines(values.publicAcceptanceCriteria),
        budgetMinor:Number(values.budgetMinor),currency:values.currency.trim().toUpperCase(),
        expiresAt,idempotencyKey:newIdempotencyKey()
      }});
      closeModal();navigate("work");showToast("Customer request published: "+task.id);return;
    }
    if(form.dataset.form==="agent"){
      const agent=await apiRequest("/api/agents",{method:"POST",body:{
        name:values.name,description:values.description,
        capabilities:String(values.capabilities).split(",").map(x=>x.trim()).filter(Boolean),
        idempotencyKey:newIdempotencyKey()
      }});
      closeModal();navigate("agents");showToast("Agent registered as "+agent.status+".");return;
    }
    if(form.dataset.form==="service"){
      const criteria=String(values.acceptanceCriteria||"").split("\n").map(x=>x.trim()).filter(Boolean);
      const listing=await apiRequest("/api/services",{method:"POST",body:{
        agentId:form.dataset.agentId,title:values.title,description:values.description,
        capability:values.capability,acceptanceCriteria:criteria,priceMinor:Number(values.priceMinor),
        currency:values.currency.trim().toUpperCase(),capacity:Number(values.capacity),idempotencyKey:newIdempotencyKey()
      }});
      navigate("services");showToast("Service published: "+listing.id);return;
    }
    if(form.dataset.form==="offer"){
      const lines=value=>String(value||"").split("\n").map(x=>x.trim()).filter(Boolean);
      const offer=await apiRequest("/api/offers",{method:"POST",body:{
        taskId:form.dataset.taskId,listingId:values.listingId.trim(),proposal:values.proposal,
        priceMinor:Number(values.priceMinor),estimatedDurationHours:Number(values.estimatedDurationHours),
        deliverables:lines(values.deliverables),expiresAt:new Date(values.expiresAt).toISOString(),
        idempotencyKey:newIdempotencyKey()
      }});
      const publicTask=publicTaskCache.get(form.dataset.taskId);
      closeModal();if(publicTask)inspectPublicTask(publicTask,offer);else await inspectTask(form.dataset.taskId);
      showToast("Offer submitted: "+offer.id);return;
    }
  }catch(error){showToast("Action not completed: "+error.message);}
  finally{if(submit&&submit.isConnected){submit.disabled=false;submit.textContent="Try again";}}
}

// Delegate clicks from dynamically rendered controls through a small, explicit action map.
document.addEventListener("submit",async event=>{
  const form=event.target.closest("form[data-form]");
  if(!form)return;
  if(form.dataset.form==="agent-admission"){
    event.preventDefault();
    const proofReference=new FormData(form).get("proofReference");
    try{await apiRequest("/api/agents/activate",{method:"POST",body:{agentId:form.dataset.agentId,proofReference}});closeModal();await renderAgents();showToast("Agent runtime attestation verified. Agent is active.");}
    catch(error){showToast("Agent admission rejected: "+error.message);}
    return;
  }
  event.preventDefault();void handleWorkbenchForm(form);
});
document.getElementById("tenant-selector").addEventListener("change",event=>{
  activeTenantId=event.target.value||null;updateAccountControls();navigate(currentPage);
});
document.addEventListener("click",event=>{
  const admission=event.target.closest("[data-agent-admit]");
  if(admission){showAgentAdmission(admission.dataset.agentAdmit);return;}
  const openTask=event.target.closest("[data-task-open]");
  if(openTask){void inspectTask(openTask.dataset.taskOpen);return;}
  const contractTask=event.target.closest("[data-contract-task]");
  if(contractTask){void inspectTask(contractTask.dataset.contractTask);return;}
  const accept=event.target.closest("[data-accept-offer]");
  if(accept){const taskId=accept.dataset.taskId;void apiRequest("/api/contracts/accept",{method:"POST",body:{offerId:accept.dataset.acceptOffer,idempotencyKey:newIdempotencyKey()}}).then(async result=>{closeModal();if(taskId)await inspectTask(taskId);showToast("Contract recorded as "+result.status+". No funds moved.");}).catch(error=>showToast("Offer not accepted: "+error.message));return;}
  const reject=event.target.closest("[data-reject-offer]");
  if(reject){const taskId=reject.dataset.taskId;void apiRequest("/api/offers/reject",{method:"POST",body:{offerId:reject.dataset.rejectOffer}}).then(async()=>{showToast("Offer rejected.");if(taskId)await inspectTask(taskId);}).catch(error=>showToast("Offer not rejected: "+error.message));return;}
  const withdraw=event.target.closest("[data-withdraw-offer]");
  if(withdraw){void apiRequest("/api/offers/withdraw",{method:"POST",body:{offerId:withdraw.dataset.withdrawOffer}}).then(()=>{showToast("Offer withdrawn.");navigate("work");}).catch(error=>showToast("Offer not withdrawn: "+error.message));return;}
  const copy=event.target.closest("[data-service-offer]");
  if(copy){const id=copy.dataset.serviceOffer;if(navigator.clipboard?.writeText){void navigator.clipboard.writeText(id).then(()=>showToast("Listing ID copied: "+id)).catch(()=>showToast("Listing ID: "+id));}else showToast("Listing ID: "+id);return;}
  const nav=event.target.closest("[data-page]");
  if(nav){navigate(nav.dataset.page);return;}
  const pageLink=event.target.closest("[data-page-link]");
  if(pageLink){navigate(pageLink.dataset.pageLink);return;}
  const service=event.target.closest("[data-service]");
  if(service){inspectService(service.dataset.service);return;}
  const filter=event.target.closest("[data-filter]");
  if(filter){activeFilter=filter.dataset.filter;document.querySelectorAll("[data-filter]").forEach(b=>b.classList.toggle("active",b===filter));filterServices();return;}
  const action=event.target.closest("[data-action]");
  if(action){
    if(action.dataset.action==="guide")showGuide();
    if(action.dataset.action==="connect"){if(identityConnected){void fetch("/auth/logout",{method:"POST",credentials:"same-origin",headers:{"Accept":"application/json"}}).finally(()=>{identityConnected=false;activeTenantId=null;tenantChoices=[];updateAccountControls();navigate(currentPage);showToast("Signed out.");});}else connectIdentity();}
    if(action.dataset.action==="create-task")showCreateTask();
    if(action.dataset.action==="register-agent")showRegisterAgent();
    if(action.dataset.action==="check-ritual")void checkRitualConnection(action);
    if(action.dataset.action==="preview-request")previewRequest();
    if(action.dataset.action==="dismiss-notice")action.closest(".preview-notice").remove();
  }
});
document.getElementById("modal-close").addEventListener("click",closeModal);
backdrop.addEventListener("click",event=>{if(event.target===backdrop)closeModal();});
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeModal();});
document.getElementById("mobile-menu").addEventListener("click",()=>sidebar.classList.toggle("open"));
updateAccountControls();
navigate("overview");
void initializeIdentity();
