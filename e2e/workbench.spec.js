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
