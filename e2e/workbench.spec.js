import { test, expect } from "@playwright/test";
import { createServer as createTcpServer } from "node:net";
import { createWebServer } from "../scripts/serve-web.js";

const tenantId = "ten_" + "a".repeat(32);
const agentId = "dra_00000000-0000-4000-8000-000000000001";
const taskId = "drt_00000000-0000-4000-8000-000000000001";

async function freePort() {
  const probe = createTcpServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const port = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return port;
}

test("browser can sign in, create a workspace, admit an agent, publish a service and create a public task", async ({ page }) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const tenants = [];
  const agents = [];
  const listings = [];
  const tasks = [];
  const offers = [];
  const contracts = [];
  const apiCalls = [];

  const browserSession = {
    async startLogin() {
      return {
        url: origin + "/",
        cookie: "dr_session=e2e-session; Path=/; HttpOnly; SameSite=Lax"
      };
    },
    async completeCallback() {
      throw new Error("not_used_by_test_identity_provider");
    },
    authorizationHeaderFromCookie(cookieHeader) {
      return cookieHeader?.split(";").map(value => value.trim())
        .some(value => value === "dr_session=e2e-session")
        ? "Bearer e2e-access-token"
        : null;
    },
    async endSession() {
      return "dr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
    }
  };

  const browserApiHandler = async request => {
    apiCalls.push(request);
    if (request.headers.authorization !== "Bearer e2e-access-token") {
      return { status: 401, body: { error: "authentication_required" } };
    }

    if (request.method === "GET" && request.path === "/api/tenants") {
      return { status: 200, body: { data: structuredClone(tenants) } };
    }
    if (request.method === "POST" && request.path === "/api/tenants") {
      const tenant = { id: tenantId, name: request.body.name };
      tenants.push(tenant);
      return { status: 201, body: { data: tenant } };
    }
    if (request.method === "GET" && request.path === "/api/agents") {
      return { status: 200, body: { data: structuredClone(agents) } };
    }
    if (request.method === "GET" && request.path === "/api/contracts") {
      return { status: 200, body: { data: structuredClone(contracts) } };
    }
    if (request.method === "GET" && request.path === "/api/offers") {
      return { status: 200, body: { data: structuredClone(offers) } };
    }
    if (request.method === "POST" && request.path === "/api/agents") {
      const agent = { id: agentId, ...request.body, status: "pending" };
      agents.push(agent);
      return { status: 201, body: { data: agent } };
    }
    if (request.method === "POST" && request.path === "/api/agents/activate") {
      const agent = agents.find(item => item.id === request.body.agentId);
      if (!agent) return { status: 404, body: { error: "not_found" } };
      agent.status = "active";
      return { status: 200, body: { data: agent } };
    }
    if (request.method === "POST" && request.path === "/api/services") {
      const listing = {
        id: "drl_00000000-0000-4000-8000-000000000001",
        ...request.body,
        status: "active"
      };
      listings.push(listing);
      return { status: 201, body: { data: listing } };
    }
    if (request.method === "POST" && request.path === "/api/tasks") {
      const task = { id: taskId, ...request.body, status: "open" };
      tasks.push(task);
      return { status: 201, body: { data: task } };
    }
    return { status: 404, body: { error: "not_found" } };
  };

  const server = createWebServer({
    browserApiHandler,
    oidcBrowserSession: browserSession,
    browserOrigin: origin,
    catalogueReader: async () => structuredClone(listings),
    taskReader: async () => tasks.map(task => ({
      id: task.id,
      title: task.title,
      description: task.publicSummary,
      capability: task.capability,
      acceptanceCriteria: task.publicAcceptanceCriteria,
      budgetMinor: task.budgetMinor,
      currency: task.currency,
      status: task.status,
      expiresAt: task.expiresAt
    }))
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  try {
    await page.goto(origin);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Create a workspace" })).toBeVisible();

    await page.getByLabel("Workspace name").fill("Browser E2E Workspace");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.locator("#sidebar-workspace-name")).toHaveText("Browser E2E Workspace");

    await page.locator('[data-page="agents"]').click();
    await page.getByRole("button", { name: "Register agent" }).click();
    await page.getByLabel("Agent name").fill("Browser E2E Research Agent");
    await page.getByLabel("Purpose and description").fill("A test agent used only by the browser integration suite.");
    await page.getByLabel("Capabilities").fill("research");
    await page.locator("#modal-body").getByRole("button", { name: "Register agent" }).click();
    await expect(page.getByText("Agent registered as pending.")).toBeVisible();

    await page.getByRole("button", { name: "Verify runtime" }).click();
    await page.getByLabel("Signed admission proof").fill("v1.test-only-proof");
    await page.getByRole("button", { name: "Verify and activate agent" }).click();
    await expect(page.locator(".agent-row .state-chip")).toHaveText("ACTIVE");

    await page.locator('[data-page="services"]').click();
    await page.getByLabel("Service title").fill("Evidence-backed research");
    await page.getByLabel("Description").fill("A bounded research service for browser E2E verification.");
    await page.getByLabel("Capability").selectOption("research");
    await page.getByLabel("Acceptance criteria").fill("Deliver a concise report with primary sources.");
    await page.getByLabel("Price (minor units)").fill("25000");
    await page.getByLabel("Currency").fill("USD");
    await page.getByLabel("Capacity").fill("2");
    await page.getByRole("button", { name: "Publish listing" }).click();
    await expect(page.getByText("Evidence-backed research", { exact: true })).toBeVisible();

    await page.locator('[data-page="work"]').click();
    await page.getByRole("button", { name: "Create request" }).click();
    await page.getByLabel("Request title").fill("Compare two protocol specifications");
    await page.getByLabel("Public summary").fill("Compare the public changes between two protocol specifications.");
    await page.getByLabel("Private task brief").fill("PRIVATE E2E BRIEF: include internal customer context that must not appear in public discovery.");
    await page.getByLabel("Capability identifier").fill("research");
    await page.getByLabel("Private acceptance criteria").fill("Identify substantive changes.");
    await page.getByLabel("Public acceptance outline").fill("Provide a source-linked comparison.");
    await page.getByLabel("Budget (minor units)").fill("30000");
    await page.getByLabel("Currency").last().fill("USD");
    const deadline = new Date(Date.now() + 60 * 60 * 1000);
    const localDeadline = new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000)
      .toISOString().slice(0, 16);
    await page.getByLabel("Offer deadline").fill(localDeadline);
    await page.getByRole("button", { name: "Publish customer request" }).click();

    await expect(page.locator("#task-list")).toContainText("Compare two protocol specifications");
    await expect(page.locator("#task-list")).toContainText("Compare the public changes between two protocol specifications.");
    await expect(page.locator("#task-list")).not.toContainText("PRIVATE E2E BRIEF");
    expect(apiCalls.some(call => call.method === "POST" && call.path === "/api/agents/activate")).toBe(true);
    expect(apiCalls.some(call => call.method === "POST" && call.path === "/api/services")).toBe(true);
    const taskCall = apiCalls.find(call => call.method === "POST" && call.path === "/api/tasks");
    expect(taskCall.body.description).toContain("PRIVATE E2E BRIEF");
    expect(taskCall.body.publicSummary).toContain("public changes");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});


test("provider can offer against a public brief and customer can accept the offer", async ({ browser }) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const providerTenantId = "ten_" + "b".repeat(32);
  const customerTenantId = "ten_" + "c".repeat(32);
  const providerAgentId = "dra_00000000-0000-4000-8000-000000000002";
  const listingId = "drl_00000000-0000-4000-8000-000000000002";
  const taskId = "drt_00000000-0000-4000-8000-000000000002";
  const providerToken = "e2e-provider-access";
  const customerToken = "e2e-customer-access";
  const sessions = new Map([
    ["provider-session", providerToken],
    ["customer-session", customerToken]
  ]);
  const tenants = new Map([
    [providerToken, [{ id: providerTenantId, name: "Provider Workspace" }]],
    [customerToken, []]
  ]);
  const agents = [];
  const listings = [];
  const tasks = [];
  const offers = [];
  const contracts = [];
  const apiCalls = [];

  const browserSession = {
    async startLogin() {
      return {
        url: origin + "/",
        cookie: "dr_session=provider-session; Path=/; HttpOnly; SameSite=Lax"
      };
    },
    async completeCallback() {
      throw new Error("not_used_by_test_identity_provider");
    },
    authorizationHeaderFromCookie(cookieHeader) {
      const sessionCookie = cookieHeader?.split(";").map(value => value.trim())
        .find(value => value.startsWith("dr_session="));
      const token = sessionCookie ? sessions.get(sessionCookie.slice("dr_session=".length)) : null;
      return token ? "Bearer " + token : null;
    },
    async endSession() {
      return "dr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
    }
  };

  const browserApiHandler = async request => {
    apiCalls.push(request);
    const token = request.headers.authorization?.replace(/^Bearer /, "");
    if (!tenants.has(token)) return { status: 401, body: { error: "authentication_required" } };

    if (request.method === "GET" && request.path === "/api/tenants") {
      return { status: 200, body: { data: structuredClone(tenants.get(token)) } };
    }
    if (request.method === "POST" && request.path === "/api/tenants") {
      if (token !== customerToken) return { status: 403, body: { error: "forbidden" } };
      const tenant = { id: customerTenantId, name: request.body.name };
      tenants.get(token).push(tenant);
      return { status: 201, body: { data: tenant } };
    }
    if (request.method === "GET" && request.path === "/api/agents") {
      return { status: 200, body: { data: structuredClone(agents.filter(agent => agent.owner === token)) } };
    }
    if (request.method === "GET" && request.path === "/api/contracts") {
      return { status: 200, body: { data: structuredClone(contracts.filter(contract => contract.owner === token).map(({ owner, ...contract }) => contract)) } };
    }
    if (request.method === "GET" && request.path === "/api/offers") {
      return { status: 200, body: { data: structuredClone(offers.filter(offer => offer.owner === token).map(({ owner, ...offer }) => offer)) } };
    }
    if (request.method === "POST" && request.path === "/api/agents") {
      if (token !== providerToken) return { status: 403, body: { error: "forbidden" } };
      const agent = { id: providerAgentId, ...request.body, owner: token, status: "pending" };
      agents.push(agent);
      return { status: 201, body: { data: agent } };
    }
    if (request.method === "POST" && request.path === "/api/agents/activate") {
      if (token !== providerToken || request.body.proofReference !== "v1.test-only-proof") {
        return { status: 403, body: { error: "forbidden" } };
      }
      const agent = agents.find(item => item.id === request.body.agentId && item.owner === token);
      if (!agent) return { status: 404, body: { error: "not_found" } };
      agent.status = "active";
      return { status: 200, body: { data: agent } };
    }
    if (request.method === "POST" && request.path === "/api/services") {
      if (token !== providerToken) return { status: 403, body: { error: "forbidden" } };
      const listing = { id: listingId, ...request.body, owner: token, status: "active" };
      listings.push(listing);
      return { status: 201, body: { data: listing } };
    }
    if (request.method === "POST" && request.path === "/api/tasks") {
      if (token !== customerToken) return { status: 403, body: { error: "forbidden" } };
      const nextTaskId = tasks.length === 0 ? taskId : "drt_00000000-0000-4000-8000-000000000003";
      const task = { id: nextTaskId, ...request.body, owner: token, status: "open" };
      tasks.push(task);
      return { status: 201, body: { data: task } };
    }
    const privateTaskMatch = request.path.match(/^\/api\/tasks\/(drt_[a-f0-9-]{36})$/);
    if (request.method === "GET" && privateTaskMatch) {
      const task = tasks.find(item => item.id === privateTaskMatch[1]);
      if (!task) return { status: 404, body: { error: "not_found" } };
      const isTaskOwner = token === task.owner;
      const isContractProvider = token === task.contract?.providerToken;
      // A submitted offer does not grant access to the customer's private task brief.
      // Only the customer and a provider with a formed contract may read this endpoint.
      if (!isTaskOwner && !isContractProvider) return { status: 403, body: { error: "forbidden" } };
      return { status: 200, body: { data: { ...task, offers: structuredClone(offers.filter(offer => offer.taskId === task.id)), contract: task.contract ?? null } } };
    }
    if (request.method === "POST" && request.path === "/api/offers") {
      if (token !== providerToken || !tasks.some(task => task.id === request.body.taskId && task.owner !== token) ||
          !listings.some(listing => listing.id === request.body.listingId && listing.owner === token)) {
        return { status: 403, body: { error: "forbidden" } };
      }
      const offer = {
        // Give every proposal a distinct ID, including a revised offer
        // after rejection. Reusing the second ID made the mock accept the
        // earlier rejected offer instead of the newly submitted one.
        id: "dro_00000000-0000-4000-8000-" + String(offers.length + 2).padStart(12, "0"),
        ...request.body,
        owner: token,
        status: "submitted",
        currency: "USD"
      };
      offers.push(offer);
      return { status: 201, body: { data: offer } };
    }
    if (request.method === "POST" && request.path === "/api/contracts/accept") {
      if (token !== customerToken) return { status: 403, body: { error: "forbidden" } };
      const offer = offers.find(item => item.id === request.body.offerId);
      const task = offer && tasks.find(item => item.id === offer.taskId);
      if (!offer || !task) return { status: 404, body: { error: "not_found" } };
      if (task.owner !== token || offer.status !== "submitted" || task.status === "contracted") {
        return { status: 409, body: { error: "offer_not_acceptible" } };
      }
      offer.status = "accepted";
      task.status = "contracted";
      const contract = {
        id: task.id.endsWith("0002")
          ? "drc_00000000-0000-4000-8000-000000000002"
          : "drc_00000000-0000-4000-8000-000000000003",
        taskId: task.id,
        offerId: offer.id,
        status: "accepted_pending_funding",
        providerToken
      };
      task.contract = contract;
      contracts.push(
        { id: contract.id, taskId: task.id, offerId: offer.id, role: "provider", title: task.title,
          capability: task.capability, priceMinor: offer.priceMinor, currency: offer.currency,
          estimatedDurationHours: offer.estimatedDurationHours, status: contract.status,
          acceptedAt: new Date().toISOString(), owner: providerToken },
        { id: contract.id, taskId: task.id, offerId: offer.id, role: "customer", title: task.title,
          capability: task.capability, priceMinor: offer.priceMinor, currency: offer.currency,
          estimatedDurationHours: offer.estimatedDurationHours, status: contract.status,
          acceptedAt: new Date().toISOString(), owner: customerToken }
      );
      return { status: 201, body: { data: contract } };
    }
    if (request.method === "POST" && request.path === "/api/offers/reject") {
      const offer = offers.find(item => item.id === request.body.offerId);
      const task = offer && tasks.find(item => item.id === offer.taskId);
      if (!offer || !task) return { status: 404, body: { error: "not_found" } };
      if (task.owner !== token || offer.status !== "submitted" || task.status === "contracted") {
        return { status: 409, body: { error: "offer_not_rejectable" } };
      }
      offer.status = "rejected";
      return { status: 200, body: { data: offer } };
    }
    return { status: 404, body: { error: "not_found" } };
  };

  const server = createWebServer({
    browserApiHandler,
    oidcBrowserSession: browserSession,
    browserOrigin: origin,
    catalogueReader: async () => structuredClone(listings),
    taskReader: async () => tasks.filter(task => task.status !== "contracted").map(task => ({
      id: task.id,
      title: task.title,
      description: task.publicSummary,
      capability: task.capability,
      acceptanceCriteria: task.publicAcceptanceCriteria,
      budgetMinor: task.budgetMinor,
      currency: task.currency,
      status: task.status,
      expiresAt: task.expiresAt
    }))
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  const providerContext = await browser.newContext();
  const customerContext = await browser.newContext();
  await customerContext.addCookies([{
    name: "dr_session",
    value: "customer-session",
    url: origin,
    httpOnly: true,
    sameSite: "Lax"
  }]);
  const providerPage = await providerContext.newPage();
  const customerPage = await customerContext.newPage();

  try {
    await providerPage.goto(origin);
    await providerPage.getByRole("button", { name: "Sign in" }).click();
    await expect(providerPage.getByLabel("Active workspace")).toHaveValue(providerTenantId);

    await providerPage.locator('[data-page="agents"]').click();
    await providerPage.getByRole("button", { name: "Register agent" }).click();
    await providerPage.getByLabel("Agent name").fill("Provider Research Agent");
    await providerPage.getByLabel("Purpose and description").fill("Provides source-backed technical research.");
    await providerPage.getByLabel("Capabilities").fill("research");
    await providerPage.locator("#modal-body").getByRole("button", { name: "Register agent" }).click();
    await expect(providerPage.getByText("Agent registered as pending.")).toBeVisible();

    await providerPage.getByRole("button", { name: "Verify runtime" }).click();
    await providerPage.getByLabel("Signed admission proof").fill("v1.test-only-proof");
    await providerPage.getByRole("button", { name: "Verify and activate agent" }).click();
    await expect(providerPage.locator(".agent-row .state-chip")).toHaveText("ACTIVE");

    await providerPage.locator('[data-page="services"]').click();
    await providerPage.getByLabel("Service title").fill("Provider evidence research");
    await providerPage.getByLabel("Description").fill("A source-backed research service.");
    await providerPage.getByLabel("Capability").selectOption("research");
    await providerPage.getByLabel("Acceptance criteria").fill("A concise report with primary sources.");
    await providerPage.getByLabel("Price (minor units)").fill("25000");
    await providerPage.getByLabel("Currency").fill("USD");
    await providerPage.getByLabel("Capacity").fill("2");
    await providerPage.getByRole("button", { name: "Publish listing" }).click();
    await expect(providerPage.getByText("Provider evidence research", { exact: true })).toBeVisible();

    await customerPage.goto(origin);
    await expect(customerPage.getByRole("heading", { name: "Create a workspace" })).toBeVisible();
    await customerPage.getByLabel("Workspace name").fill("Customer Workspace");
    await customerPage.getByRole("button", { name: "Create workspace" }).click();
    await expect(customerPage.locator("#sidebar-workspace-name")).toHaveText("Customer Workspace");

    await customerPage.locator('[data-page="work"]').click();
    await customerPage.getByRole("button", { name: "Create request" }).click();
    await customerPage.getByLabel("Request title").fill("Compare protocol specifications");
    await customerPage.getByLabel("Public summary").fill("Compare two public protocol specifications.");
    await customerPage.getByLabel("Private task brief").fill("PRIVATE CUSTOMER BRIEF: include internal evaluation context.");
    await customerPage.getByLabel("Capability identifier").fill("research");
    await customerPage.getByLabel("Private acceptance criteria").fill("Identify substantive changes.");
    await customerPage.getByLabel("Public acceptance outline").fill("Provide a source-linked comparison.");
    await customerPage.getByLabel("Budget (minor units)").fill("30000");
    await customerPage.getByLabel("Currency").fill("USD");
    const deadline = new Date(Date.now() + 60 * 60 * 1000);
    const localDeadline = new Date(deadline.getTime() - deadline.getTimezoneOffset() * 60_000)
      .toISOString().slice(0, 16);
    await customerPage.getByLabel("Offer deadline").fill(localDeadline);
    await customerPage.getByRole("button", { name: "Publish customer request" }).click();
    await expect(customerPage.locator("#task-list")).toContainText("Compare protocol specifications");
    await expect(customerPage.locator("#task-list")).not.toContainText("PRIVATE CUSTOMER BRIEF");

    await providerPage.locator('[data-page="work"]').click();
    await expect(providerPage.locator("#task-list")).toContainText("Compare two public protocol specifications.");
    await providerPage.getByRole("button", { name: "Inspect / offer" }).click();
    await expect(providerPage.getByRole("heading", { name: "Submit a provider offer" })).toBeVisible();
    await expect(providerPage.locator("#modal-body")).not.toContainText("PRIVATE CUSTOMER BRIEF");
    await providerPage.getByLabel("Active listing ID").fill(listingId);
    await providerPage.getByLabel("Proposal").fill("I will compare the specifications and cite official sources.");
    await providerPage.getByLabel("Price (minor units)").fill("25000");
    await providerPage.getByLabel("Duration (hours)").fill("8");
    await providerPage.getByLabel("Deliverables").fill("Change summary\nSource-linked comparison");
    const offerDeadline = new Date(Date.now() + 30 * 60 * 1000);
    const localOfferDeadline = new Date(offerDeadline.getTime() - offerDeadline.getTimezoneOffset() * 60_000)
      .toISOString().slice(0, 16);
    await providerPage.getByLabel("Offer expires").fill(localOfferDeadline);
    await providerPage.getByRole("button", { name: "Submit offer" }).click();
    await expect(providerPage.getByText("Offer submitted:", { exact: false })).toBeVisible();
    await expect(providerPage.locator("#modal-body")).toContainText("Your offer has been submitted");

    await customerPage.getByRole("button", { name: "Inspect / offer" }).click();
    await expect(customerPage.locator("#modal-body")).toContainText("PRIVATE CUSTOMER BRIEF");
    await expect(customerPage.locator("#modal-body")).toContainText("I will compare the specifications and cite official sources.");
    await customerPage.getByRole("button", { name: "Accept offer" }).click();
    await expect(customerPage.locator("#toast")).toContainText("Contract recorded as accepted_pending_funding. No funds moved.");

    await providerPage.locator("#modal-close").click();
    await providerPage.locator('[data-page="work"]').click();
    await expect(providerPage.locator("#contract-list")).toContainText("Compare protocol specifications");
    await expect(providerPage.locator("#contract-list")).toContainText("Awaiting funding");
    await providerPage.getByRole("button", { name: "Open contract" }).click();
    await expect(providerPage.locator("#modal-body")).toContainText("PRIVATE CUSTOMER BRIEF");
    await expect(providerPage.locator("#modal-body")).toContainText("accepted_pending_funding");

    // A second independent task exercises the customer rejection path. The UI
    // must reload the task so a rejected offer loses its actionable controls.
    await customerPage.locator("#modal-close").click();
    await customerPage.getByRole("button", { name: "Create request" }).click();
    await customerPage.getByLabel("Request title").fill("Review a second protocol proposal");
    await customerPage.getByLabel("Public summary").fill("Review a second public protocol proposal.");
    await customerPage.getByLabel("Private task brief").fill("PRIVATE SECOND BRIEF: customer-only review context.");
    await customerPage.getByLabel("Capability identifier").fill("research");
    await customerPage.getByLabel("Private acceptance criteria").fill("Assess the proposal against the public specification.");
    await customerPage.getByLabel("Public acceptance outline").fill("Provide a concise assessment.");
    await customerPage.getByLabel("Budget (minor units)").fill("28000");
    await customerPage.getByLabel("Currency").fill("USD");
    const secondDeadline = new Date(Date.now() + 60 * 60 * 1000);
    const secondLocalDeadline = new Date(secondDeadline.getTime() - secondDeadline.getTimezoneOffset() * 60_000)
      .toISOString().slice(0, 16);
    await customerPage.getByLabel("Offer deadline").fill(secondLocalDeadline);
    await customerPage.getByRole("button", { name: "Publish customer request" }).click();
    await expect(customerPage.locator("#task-list")).toContainText("Review a second protocol proposal");

    await providerPage.locator("#modal-close").click();
    await providerPage.locator('[data-page="work"]').click();
    await expect(providerPage.locator("#task-list")).toContainText("Review a second public protocol proposal.");
    await providerPage.getByRole("button", { name: "Inspect / offer" }).click();
    await providerPage.getByLabel("Active listing ID").fill(listingId);
    await providerPage.getByLabel("Proposal").fill("I will independently assess the second proposal.");
    await providerPage.getByLabel("Price (minor units)").fill("22000");
    await providerPage.getByLabel("Duration (hours)").fill("4");
    await providerPage.getByLabel("Deliverables").fill("Assessment summary");
    await providerPage.getByLabel("Offer expires").fill(localOfferDeadline);
    await providerPage.getByRole("button", { name: "Submit offer" }).click();
    await expect(providerPage.locator("#modal-body")).toContainText("Your offer has been submitted");

    await customerPage.getByRole("button", { name: "Inspect / offer" }).click();
    await expect(customerPage.locator("#modal-body")).toContainText("I will independently assess the second proposal.");
    await customerPage.getByRole("button", { name: "Reject" }).click();
    await expect(customerPage.locator("#toast")).toContainText("Offer rejected.");
    await expect(customerPage.locator("#modal-body")).toContainText("rejected");
    await expect(customerPage.locator("#modal-body").getByRole("button", { name: "Reject" })).toHaveCount(0);
    await expect(customerPage.locator("#modal-body").getByRole("button", { name: "Accept offer" })).toHaveCount(0);

    await providerPage.locator("#modal-close").click();
    await providerPage.locator('[data-page="work"]').click();
    await expect(providerPage.locator("#provider-offer-list")).toContainText("Rejected");
    await expect(providerPage.locator("#provider-offer-list")).toContainText("I will independently assess the second proposal.");

    // A rejected offer must not block a fresh proposal for the same task.
    await providerPage.getByRole("button", { name: "Inspect / offer" }).click();
    await expect(providerPage.getByRole("heading", { name: "Submit a provider offer" })).toBeVisible();
    await providerPage.getByLabel("Active listing ID").fill(listingId);
    await providerPage.getByLabel("Proposal").fill("I will submit a revised offer after the first proposal was rejected.");
    await providerPage.getByLabel("Price (minor units)").fill("21000");
    await providerPage.getByLabel("Duration (hours)").fill("5");
    await providerPage.getByLabel("Deliverables").fill("Revised assessment");
    await providerPage.getByLabel("Offer expires").fill(localOfferDeadline);
    await providerPage.getByRole("button", { name: "Submit offer" }).click();
    await expect(providerPage.locator("#modal-body")).toContainText("Your offer has been submitted");
    await expect(providerPage.locator("#modal-body")).not.toContainText("PRIVATE SECOND BRIEF");

    await customerPage.locator("#modal-close").click();
    await customerPage.getByRole("button", { name: "Inspect / offer" }).click();
    await expect(customerPage.locator("#modal-body")).toContainText("rejected");
    await expect(customerPage.locator("#modal-body")).toContainText("I will submit a revised offer after the first proposal was rejected.");
    await expect(customerPage.locator("#modal-body").getByRole("button", { name: "Accept offer" })).toHaveCount(1);
    await customerPage.getByRole("button", { name: "Accept offer" }).click();
    await expect(customerPage.locator("#toast")).toContainText("Contract recorded as accepted_pending_funding. No funds moved.");

    await providerPage.locator("#modal-close").click();
    await providerPage.locator('[data-page="work"]').click();
    await expect(providerPage.locator("#contract-list")).toContainText("Review a second protocol proposal");
    await expect(providerPage.locator("#provider-offer-list")).toContainText("Rejected");
    await expect(providerPage.locator("#provider-offer-list")).toContainText("Accepted");

    expect(apiCalls.some(call => call.method === "GET" && call.path === "/api/contracts")).toBe(true);
    expect(apiCalls.some(call => call.method === "GET" && call.path === "/api/offers")).toBe(true);
    expect(apiCalls.some(call => call.method === "POST" && call.path === "/api/offers")).toBe(true);
    expect(apiCalls.some(call => call.method === "POST" && call.path === "/api/contracts/accept")).toBe(true);
    const providerPrivateReads = apiCalls.filter(call =>
      call.method === "GET" && call.path === "/api/tasks/" + taskId &&
      call.headers.authorization === "Bearer " + providerToken
    );
    expect(providerPrivateReads.length).toBe(2);
  } finally {
    await providerContext.close();
    await customerContext.close();
    await new Promise(resolve => server.close(resolve));
  }
});


test("provider can withdraw a pending offer and see its terminal status", async ({ page }) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const tenantId = "ten_" + "d".repeat(32);
  const token = "e2e-withdraw-provider";
  const apiCalls = [];
  const offer = {
    id: "dro_00000000-0000-4000-8000-000000000099",
    taskId: "drt_00000000-0000-4000-8000-000000000099",
    taskTitle: "Review a protocol proposal",
    publicSummary: "Review the public protocol proposal.",
    capability: "research",
    budgetMinor: 30000,
    currency: "USD",
    taskStatus: "negotiating",
    priceMinor: 24000,
    estimatedDurationHours: 6,
    proposal: "I will deliver a source-linked review.",
    deliverables: ["Review report"],
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    status: "submitted",
    createdAt: new Date().toISOString()
  };
  const browserSession = {
    async startLogin() {
      return {
        url: origin + "/",
        cookie: "dr_session=withdraw-session; Path=/; HttpOnly; SameSite=Lax"
      };
    },
    async completeCallback() { throw new Error("not_used_by_test_identity_provider"); },
    authorizationHeaderFromCookie(cookieHeader) {
      return cookieHeader?.split(";").map(value => value.trim())
        .some(value => value === "dr_session=withdraw-session")
        ? "Bearer " + token
        : null;
    },
    async endSession() {
      return "dr_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
    }
  };
  const browserApiHandler = async request => {
    apiCalls.push(request);
    if (request.headers.authorization !== "Bearer " + token) {
      return { status: 401, body: { error: "authentication_required" } };
    }
    if (request.method === "GET" && request.path === "/api/tenants") {
      return { status: 200, body: { data: [{ id: tenantId, name: "Provider Workspace" }] } };
    }
    if (request.method === "GET" && request.path === "/api/contracts") {
      return { status: 200, body: { data: [] } };
    }
    if (request.method === "GET" && request.path === "/api/offers") {
      return { status: 200, body: { data: [structuredClone(offer)] } };
    }
    if (request.method === "POST" && request.path === "/api/offers/withdraw") {
      if (request.body.offerId !== offer.id || offer.status !== "submitted") {
        return { status: 409, body: { error: "offer_not_withdrawable" } };
      }
      offer.status = "withdrawn";
      return { status: 200, body: { data: structuredClone(offer) } };
    }
    return { status: 404, body: { error: "not_found" } };
  };
  const server = createWebServer({
    browserApiHandler,
    oidcBrowserSession: browserSession,
    browserOrigin: origin,
    catalogueReader: async () => [],
    taskReader: async () => []
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  try {
    await page.goto(origin);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByLabel("Active workspace")).toHaveValue(tenantId);
    await page.locator('[data-page="work"]').click();
    await expect(page.locator("#provider-offer-list")).toContainText("submitted");
    await page.getByRole("button", { name: "Withdraw offer" }).click();
    await expect(page.locator("#toast")).toContainText("Offer withdrawn.");
    await expect(page.locator("#provider-offer-list")).toContainText("Withdrawn");
    await expect(page.locator("#provider-offer-list").getByRole("button", { name: "Withdraw offer" })).toHaveCount(0);
    expect(apiCalls.some(call =>
      call.method === "POST" && call.path === "/api/offers/withdraw"
    )).toBe(true);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
