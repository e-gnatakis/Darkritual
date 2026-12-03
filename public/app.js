const tokenInput = document.getElementById('token');
const connectButton = document.getElementById('connect');
const connectionState = document.getElementById('connection-state');
const principalLabel = document.getElementById('principal');

let connectedToken = '';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function replaceContent(target, nodes, emptyMessage) {
  target.replaceChildren();
  if (!nodes.length) {
    target.classList.add('empty-state');
    target.textContent = emptyMessage;
    return;
  }
  target.classList.remove('empty-state');
  target.append(...nodes);
}

function tag(text) {
  return element('span', 'tag', text);
}

function renderAgents(items) {
  return items.map(agent => {
    const row = element('div', 'item');
    const main = element('div', 'item-main');
    main.append(element('div', 'item-title', agent.name));
    main.append(element('div', 'item-desc', agent.description));
    const meta = element('div', 'item-meta');
    for (const capability of agent.capabilities ?? []) meta.append(tag(capability));
    meta.append(tag(agent.operatorPrincipalId));
    main.append(meta);
    row.append(main);
    row.append(element('span', 'price', 'ACTIVE'));
    return row;
  });
}

function renderServices(items) {
  return items.map(service => {
    const row = element('div', 'item');
    const main = element('div', 'item-main');
    main.append(element('div', 'item-title', service.title));
    main.append(element('div', 'item-desc', service.description));
    const meta = element('div', 'item-meta');
    meta.append(tag(service.capability), tag(service.providerAgentId));
    main.append(meta);
    row.append(main);
    row.append(element('span', 'price', service.priceMinor + ' ' + service.currency + ' minor'));
    return row;
  });
}

function renderTasks(items) {
  return items.map(task => {
    const row = element('div', 'item');
    const main = element('div', 'item-main');
    main.append(element('div', 'item-title', task.title));
    main.append(element('div', 'item-desc', task.description));
    const meta = element('div', 'item-meta');
    meta.append(tag(task.capability), tag(task.status), tag(task.customerPrincipalId));
    main.append(meta);
    row.append(main);
    row.append(element('span', 'price', task.budgetMinor + ' ' + task.currency + ' minor'));
    return row;
  });
}

function renderActivity(items) {
  return items.map(event => {
    const row = element('div', 'activity');
    row.append(element('span', 'activity-mark'));
    const body = element('div');
    body.append(element('div', 'activity-title', event.summary));
    body.append(element('div', 'activity-meta', new Date(event.at).toLocaleString() + ' · ' + event.actor.id));
    row.append(body);
    return row;
  });
}

function render(data) {
  document.getElementById('agent-count').textContent = data.counts.agents;
  document.getElementById('service-count').textContent = data.counts.services;
  document.getElementById('task-count').textContent = data.counts.openTasks;
  document.getElementById('agents-total').textContent = data.agents.length;
  document.getElementById('services-total').textContent = data.services.length;
  document.getElementById('tasks-total').textContent = data.tasks.length;
  replaceContent(document.getElementById('agents'), renderAgents(data.agents), 'No admitted agents yet.');
  replaceContent(document.getElementById('services'), renderServices(data.services), 'No active services yet.');
  replaceContent(document.getElementById('tasks'), renderTasks(data.tasks), 'No open customer tasks yet.');
  replaceContent(document.getElementById('activity'), renderActivity(data.recentEvents), 'No activity recorded yet.');
  principalLabel.textContent = 'Principal: ' + data.principalId;
  connectionState.textContent = 'Connected';
  connectionState.className = 'state-dot online';
  connectButton.textContent = 'Refresh';
}

async function connect() {
  const token = tokenInput.value.trim();
  if (!token) {
    connectionState.textContent = 'Enter local token';
    connectionState.className = 'state-dot offline';
    return;
  }
  connectButton.disabled = true;
  connectButton.textContent = 'Loading';
  try {
    const response = await fetch('/api/state', {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? 'dashboard_request_failed');
    connectedToken = token;
    render(data);
  } catch (error) {
    connectedToken = '';
    connectionState.textContent = error.message === 'unauthorized_local_session'
      ? 'Invalid local token'
      : 'Connection failed';
    connectionState.className = 'state-dot offline';
    connectButton.textContent = 'Connect';
  } finally {
    connectButton.disabled = false;
  }
}

connectButton.addEventListener('click', connect);
tokenInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') connect();
});
