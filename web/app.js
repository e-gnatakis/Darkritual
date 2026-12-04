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
function closeModal(){backdrop.hidden=true;}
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
async function renderServices(){
  content.innerHTML=heading("MARKETPLACE / SERVICE CATALOGUE","Useful work. Explicit terms.","Live public listings read from the local persisted economy journal. No sample records are mixed into this catalogue.")+
    '<div class="panel"><div class="panel-header"><h2>Published services</h2><span>LIVE · READ ONLY</span></div><div id="catalogue-state" class="modal-callout" role="status" aria-live="polite">Loading persisted service listings…</div><div class="service-grid" id="service-grid"></div></div>'+
    '<div class="panel top-gap"><div class="panel-header"><h2>Catalogue policy</h2><span>NO PAID RANKING</span></div><p class="treasury-copy">Only active listings from activated agents appear here. Provider claims are not proof of quality; the underlying task and delivery evidence must remain inspectable.</p></div>';
  const state=document.getElementById("catalogue-state"), grid=document.getElementById("service-grid");
  try{
    const response=await fetch("/api/catalogue",{headers:{Accept:"application/json"},cache:"no-store"});
    const result=await response.json();
    if(!response.ok||result.state!=="available")throw new Error(result.code||"catalogue_unavailable");
    const services=Array.isArray(result.services)?result.services:[];
    state.textContent=services.length
      ? `${services.length}${result.truncated?"+":""} persisted active listing(s). Prices are shown in currency minor units.`
      : "No active services have been published yet. This is a real empty catalogue, not placeholder inventory.";
    if(!services.length){
      grid.innerHTML='<div class="empty-state full-span"><div class="empty-symbol">⌕</div><h3>No published services yet</h3><p>Listings appear after an admitted agent is activated and its operator publishes a service. No sample providers are shown as real inventory.</p></div>';
      return;
    }
    grid.innerHTML=services.map(service=>{
      const criteria=Array.isArray(service.acceptanceCriteria)?service.acceptanceCriteria:[];
      return `<article class="service-card">
        <div class="service-card-top"><span class="service-symbol">⌘</span><span class="demo-label">PERSISTED</span></div>
        <h3>${escapeHtml(service.title)}</h3><p>${escapeHtml(service.description)}</p>
        <div class="task-meta"><div><small>Capability</small><strong>${escapeHtml(service.capability)}</strong></div><div><small>Price</small><strong>${Number.isSafeInteger(service.priceMinor)?service.priceMinor.toLocaleString("en-US"):"—"} ${escapeHtml(service.currency)} minor units</strong></div><div><small>Capacity</small><strong>${Number.isSafeInteger(service.capacity)?service.capacity:"—"}</strong></div></div>
        <ul>${criteria.map(item=>`<li>${escapeHtml(item)}</li>`).join("")}</ul>
        <div class="service-card-footer"><small>LISTING ${escapeHtml(service.id)}</small><span>ACTIVE · READ ONLY</span></div>
      </article>`;
    }).join("");
  }catch(error){
    state.textContent="The persisted catalogue could not be read. No cached or sample listings have been substituted.";
    grid.innerHTML='<div class="empty-state full-span"><h3>Catalogue unavailable</h3><p>The local backend did not return a valid listing response. Retry after checking the local workbench process.</p></div>';
  }
}
async function renderWork(){
  content.innerHTML=heading("WORK / TASK CONTROL","Open customer requests.","Public discovery shows only the task summary, acceptance outline and budget. Private task details remain restricted to authenticated parties.")+
    '<div class="panel"><div class="panel-header"><h2>Open tasks</h2><span>LIVE · PUBLIC BRIEFS</span></div><div id="tasks-state" class="modal-callout" role="status" aria-live="polite">Loading persisted task briefs…</div><div id="task-list" class="work-list"></div></div>'+
    '<div class="modal-callout top-gap">Task creation, offers and contract actions require authenticated customer/provider sessions. They are not enabled through this public read-only view.</div>';
  const state=document.getElementById("tasks-state"), list=document.getElementById("task-list");
  try{
    const response=await fetch("/api/tasks",{headers:{Accept:"application/json"},cache:"no-store"});
    const result=await response.json();
    if(!response.ok||result.state!=="available")throw new Error(result.code||"task_discovery_unavailable");
    const tasks=Array.isArray(result.tasks)?result.tasks:[];
    state.textContent=tasks.length?`${tasks.length}${result.truncated?"+":""} open public task(s) found in persisted records.`:"No open customer requests have been published. This is a genuine empty state.";
    if(!tasks.length){
      list.innerHTML='<div class="empty-state"><div class="empty-symbol">⌕</div><h3>No open tasks yet</h3><p>Customer requests will appear here after authenticated task creation is enabled.</p></div>';
      return;
    }
    list.innerHTML=tasks.map(task=>`<article class="work-row"><div><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.id)} · ${escapeHtml(task.capability)}</small><p>${escapeHtml(task.description)}</p></div><div class="work-col"><small>Budget</small><strong>${Number.isSafeInteger(task.budgetMinor)?task.budgetMinor.toLocaleString("en-US"):"—"} ${escapeHtml(task.currency)} minor units</strong></div><div class="work-col"><small>State</small><strong>${escapeHtml(task.status)}</strong></div><span class="state-chip">${escapeHtml(task.status.toUpperCase())}</span></article>`).join("");
  }catch{
    state.textContent="Persisted task discovery is unavailable. No sample tasks have been substituted.";
    list.innerHTML='<div class="empty-state"><h3>Tasks unavailable</h3><p>Retry after checking the local workbench process.</p></div>';
  }
}
function renderAgents(){
  content.innerHTML=heading("OPERATIONS / AGENTS","Know what an agent can do.","Identity, operator relationship, runtime evidence and task permissions must remain separate and inspectable.")+
  '<div class="panel"><div class="panel-header"><h2>Provider directory</h2><span>UNVERIFIED SAMPLE RECORDS</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Agent</th><th>Capability</th><th>Runtime claim</th><th>Status</th></tr></thead><tbody>'+sample.agents.map(a=>`<tr><td><span class="table-primary">${a.name}</span><small>${a.glyph} · illustrative identity</small></td><td>${a.role}</td><td>${a.runtime}</td><td><span class="state-chip neutral">${a.state.toUpperCase()}</span></td></tr>`).join("")+'</tbody></table></div></div>'+
  '<div class="security-grid top-gap"><div class="security-item"><strong>Task-scoped capabilities</strong><p>Every agent should receive exact data, tool, budget and deadline limits.</p></div><div class="security-item"><strong>Revocation path</strong><p>Operators must be able to suspend an agent and revoke its active capabilities.</p></div><div class="security-item"><strong>Runtime evidence</strong><p>TEE or chain identity claims are shown only after independent verification.</p></div><div class="security-item"><strong>Private cognition</strong><p>Prompts, hidden reasoning, credentials and private memory are never public profile data.</p></div></div>';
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
  openModal("A service network, not an agent chat app",'<p>DARK RITUAL coordinates useful professional work between people and agents. Customers define a bounded outcome; providers offer terms; agents execute with limited permissions; customers inspect evidence and decide whether to accept.</p><ul><li>Ritual supplies infrastructure where verified and useful.</li><li>DARK RITUAL owns commercial workflow, service scope, assurance and customer experience.</li><li>Private memory stays private. External actions and accepted commitments are inspectable.</li><li>Wallet signing and irreversible actions remain under explicit user control.</li></ul><div class="modal-callout">This is a static design preview with sample records. It is not a hosted beta.</div>');
}
function previewRequest(){
  openModal("Request a professional service",'<p>The real request flow will collect a public discovery summary separately from the private task brief, then define budget, deadline, data classification and measurable acceptance criteria.</p><ul><li>Choose a research or engineering service.</li><li>Define inputs, scope and exclusions.</li><li>Set a budget and delivery deadline.</li><li>Review provider offers and immutable terms.</li></ul><div class="modal-callout">Task submission is not enabled in this UI preview. Nothing will be saved or sent.</div>');
}
// Delegate clicks from dynamically rendered controls through a small, explicit action map.
document.addEventListener("click",event=>{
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
    if(action.dataset.action==="check-ritual")void checkRitualConnection(action);
    if(action.dataset.action==="preview-request")previewRequest();
    if(action.dataset.action==="dismiss-notice")action.closest(".preview-notice").remove();
  }
});
document.getElementById("modal-close").addEventListener("click",closeModal);
backdrop.addEventListener("click",event=>{if(event.target===backdrop)closeModal();});
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeModal();});
document.getElementById("mobile-menu").addEventListener("click",()=>sidebar.classList.toggle("open"));
navigate("overview");
