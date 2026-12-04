// End-to-end tests of the employee support journey:
//   Login -> AI Support (the landing page) -> describe issue -> AI answer
//   -> resolve OR escalate to a ticket -> dashboard counts update.
// The dashboard is no longer in the navigation, so tests open it by URL.
//
// New concept: these tests used to rely on a simulated login and a mock AI
// that lived inside the frontend. Both are now real backend features, so the
// tests "fake the backend" instead: `page.route(...)` intercepts every request
// the browser sends to the API and answers with canned data. No FastAPI server
// is needed, and every test starts with a fresh, independent browser context.
import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

// `next dev` compiles each route on its first visit. With several workers
// hitting a fresh server, login -> chat -> dashboard can need more than the
// default 30 s, so give every test here a longer budget (assertions unchanged).
test.setTimeout(90_000);

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const API = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");

const EMPLOYEE = {
  id: "u-emp",
  name: "Alex Morgan",
  email: "alex@contoso.com",
  role: "employee",
};

function makeTicket(
  n: number,
  status: "Open" | "In Progress" | "Resolved",
  subject = `Existing issue ${n}`,
) {
  return {
    id: `TICKET-${n}`,
    requester_name: EMPLOYEE.name,
    requester_email: EMPLOYEE.email,
    subject,
    category: "Other",
    priority: "Medium",
    status,
    description: "Seeded ticket.",
    assignee_name: null,
    assignee_email: null,
    resolved_at: null,
    created_at: `2026-01-0${n}T09:00:00.000Z`,
  };
}

// The employee already has 3 tickets: 1 Open, 1 In Progress, 1 Resolved.
function seedTickets() {
  return [
    makeTicket(3, "Open"),
    makeTicket(2, "In Progress"),
    makeTicket(1, "Resolved"),
  ];
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
};

// ---------------------------------------------------------------------------
// Backend mock
// ---------------------------------------------------------------------------

interface MockOptions {
  /** Text the "AI" answers with for every chat message. */
  aiReply?: string;
  /** Fail POST /conversations/{id}/messages with a 500. */
  chatFails?: boolean;
}

interface MockState {
  tickets: ReturnType<typeof makeTicket>[];
  /** Bodies of every POST /tickets, in order. */
  createdTicketBodies: Record<string, unknown>[];
  /** Messages the browser sent to the chat endpoint, in order. */
  chatMessages: string[];
}

/**
 * Answer every request the app sends to the backend. State (the ticket list)
 * lives in `state`, so a ticket created in one step shows up when the
 * dashboard reloads its list in a later step, like the real server would.
 */
async function mockBackend(
  page: Page,
  options: MockOptions = {},
): Promise<MockState> {
  const state: MockState = {
    tickets: seedTickets(),
    createdTicketBodies: [],
    chatMessages: [],
  };
  const reply = (
    options.aiReply ?? "Here are some steps that should help you."
  ).trim();

  await page.route(
    (url) => url.href.startsWith(API + "/"),
    async (route: Route, request: Request) => {
      const method = request.method();
      const path = new URL(request.url()).pathname;
      const fulfill = (status: number, json?: unknown) =>
        route.fulfill({
          status,
          headers: CORS,
          ...(json === undefined ? {} : { json }),
        });

      if (method === "OPTIONS") return fulfill(204);

      if (method === "POST" && path === "/auth/login") {
        return fulfill(200, {
          access_token: "tok-emp",
          token_type: "bearer",
          user: EMPLOYEE,
        });
      }
      if (method === "GET" && path === "/auth/me") {
        return fulfill(200, EMPLOYEE);
      }
      if (method === "GET" && path === "/conversations/history") {
        return fulfill(200, []);
      }
      if (method === "GET" && path === "/tickets") {
        return fulfill(200, state.tickets);
      }
      if (method === "POST" && path === "/tickets") {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.createdTicketBodies.push(body);
        const created = {
          ...makeTicket(state.tickets.length + 1, "Open", String(body.subject)),
          category: body.category as string,
          priority: body.priority as string,
          description: String(body.description),
          created_at: new Date().toISOString(),
        };
        state.tickets = [created, ...state.tickets];
        return fulfill(201, created);
      }

      if (method === "POST" && path === "/conversations") {
        return fulfill(201, conversation("conv-1", []));
      }
      const chat = path.match(/^\/conversations\/([^/]+)\/messages$/);
      if (method === "POST" && chat) {
        if (options.chatFails) return fulfill(500, { detail: "AI is down" });
        const { content } = request.postDataJSON() as { content: string };
        state.chatMessages.push(content);
        return fulfill(
          200,
          conversation(chat[1], [
            { role: "user", content },
            { role: "assistant", content: reply },
          ]),
        );
      }

      return fulfill(404, { detail: "Not mocked" });
    },
  );
  return state;
}

function conversation(
  id: string,
  messages: { role: "user" | "assistant"; content: string }[],
) {
  const now = new Date().toISOString();
  return {
    id,
    employee_id: EMPLOYEE.id,
    status: "active",
    messages: messages.map((m) => ({ ...m, created_at: now })),
    created_at: now,
    updated_at: now,
    message_count: messages.length,
  };
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

/** Sign in through the real login form; the backend answers are mocked. */
async function signIn(page: Page) {
  await page.goto("/login");
  // Let the dev server finish compiling and React attach its handlers, so the
  // click below is handled by React rather than a plain HTML form submit.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Work email").fill(EMPLOYEE.email);
  await page.getByLabel("Password").fill("Passw0rdOK");
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page).toHaveURL(/\/ai-support$/, { timeout: 30_000 });
}

const stat = (page: Page, label: string) => page.getByTestId(`stat-${label}`);

/**
 * Open the dashboard by URL. The chat page has no link to it, and the
 * signed-in session is restored from localStorage after the reload.
 */
async function openDashboard(page: Page) {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test("sign in lands on AI Support; the dashboard shows the user's own ticket counts", async ({
  page,
}) => {
  await mockBackend(page);
  await signIn(page);
  await expect(
    page.getByRole("heading", { name: "How can I help you today?" }),
  ).toBeVisible();

  await openDashboard(page);
  await expect(page.getByRole("heading", { name: /Alex!/ })).toBeVisible();
  await expect(stat(page, "Total tickets")).toHaveText("3");
  await expect(stat(page, "Open")).toHaveText("1");
  await expect(stat(page, "In Progress")).toHaveText("1");
  await expect(stat(page, "Resolved")).toHaveText("1");
});

test("resolving an issue with the AI does not create a ticket", async ({
  page,
}) => {
  const state = await mockBackend(page, {
    aiReply: "Reset it at **passwordreset.contoso.com** using your phone.",
  });
  await signIn(page);

  // Employees land on the chat; no navigation is needed.
  await expect(
    page.getByRole("heading", { name: "How can I help you today?" }),
  ).toBeVisible();

  const input = page.getByLabel("Message the AI assistant");
  await input.fill("I forgot my password");
  await input.press("Enter");

  // The answer comes from POST /conversations/{id}/messages (mocked).
  await expect(page.getByText("passwordreset.contoso.com")).toBeVisible();
  expect(state.chatMessages).toEqual(["I forgot my password"]);
  await expect(
    page.getByText("Did this solve your issue?").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Yes, it works" }).click();

  await expect(page.getByText(/glad that fixed it/)).toBeVisible();
  await page.getByRole("button", { name: "Start a new chat" }).click();
  await expect(page.getByText(/glad that fixed it/)).toHaveCount(0);

  await openDashboard(page);
  await expect(stat(page, "Total tickets")).toHaveText("3");
  expect(state.createdTicketBodies).toHaveLength(0);
});

test("topic card escalates to a confirmed ticket that updates the dashboard", async ({
  page,
}) => {
  const state = await mockBackend(page, {
    aiReply: "Check the portal address is **vpn.contoso.com** and retry.",
  });
  await signIn(page);
  await openDashboard(page);
  await expect(stat(page, "Total tickets")).toHaveText("3");
  await expect(stat(page, "Open")).toHaveText("1");

  // The Home page no longer lists topics, so open AI Support with the VPN
  // topic in the URL; the page asks the starter question itself.
  await page.goto("/ai-support?topic=vpn");
  await expect(page).toHaveURL(/\/ai-support/, { timeout: 30_000 });
  await expect(
    page.getByText("My VPN is not connecting. How can I fix it?").first(),
  ).toBeVisible();
  await expect(page.getByText("vpn.contoso.com")).toBeVisible();

  await page.getByRole("button", { name: "No, still an issue" }).click();
  await expect(
    page.getByRole("heading", { name: "Review ticket before submitting" }),
  ).toBeVisible();
  expect(state.createdTicketBodies).toHaveLength(0); // nothing sent yet

  await page.getByRole("button", { name: /Confirm & create ticket/ }).click();
  // The id now comes from the (mocked) server response.
  await expect(
    page.getByText(/Your ticket TICKET-4 has been created/),
  ).toBeVisible();
  // The requester is NOT sent: the server reads it from the token.
  expect(state.createdTicketBodies).toEqual([
    {
      subject: "VPN not connecting",
      description: expect.stringContaining("My VPN is not connecting"),
      category: "Network",
      priority: "High",
    },
  ]);

  await page.getByRole("link", { name: "View on dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(stat(page, "Total tickets")).toHaveText("4");
  await expect(stat(page, "Open")).toHaveText("2");
  await expect(page.getByText("VPN not connecting").first()).toBeVisible();
  await expect(
    page.getByText("TICKET-4 created", { exact: true }),
  ).toBeVisible();
});

test("cancelling the ticket draft creates nothing", async ({ page }) => {
  const state = await mockBackend(page);
  await signIn(page);

  await page.goto("/ai-support?topic=printer");
  await expect(
    page.getByText("Did this solve your issue?").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "No, still an issue" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText(/haven't created a ticket/)).toBeVisible();
  expect(state.createdTicketBodies).toHaveLength(0);

  await page.goto("/dashboard");
  await expect(stat(page, "Total tickets")).toHaveText("3");
});

test("a failing AI call shows an apology and suggested topics, not resolution buttons", async ({
  page,
}) => {
  await mockBackend(page, { chatFails: true });
  await signIn(page);

  await page.goto("/ai-support");
  const input = page.getByLabel("Message the AI assistant");
  await input.fill("Can I get a standing desk?");
  await page.getByRole("button", { name: "Send message" }).click();

  await expect(
    page.getByText(/hit a problem reaching the assistant/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Yes, it works" })).toHaveCount(
    0,
  );
});

test("the main nav links Home, AI Support, Create Ticket and My Tickets", async ({
  page,
}) => {
  await mockBackend(page);
  await signIn(page);

  // The chat page has no Main nav until the logo toggle opens the modules view.
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav).toHaveCount(0);
  await page
    .getByRole("button", { name: "Switch between chats and modules" })
    .click();
  await expect(nav.getByRole("listitem")).toHaveText([
    "Home",
    "AI Support",
    "Create Ticket",
    "My Tickets",
  ]);
  await nav.getByRole("link", { name: "My Tickets" }).click();
  await expect(page).toHaveURL(/\/tickets$/);

  // Other employee pages keep the app shell with four links.
  await expect(nav.getByRole("link")).toHaveText([
    "Home",
    "AI Support",
    "Create Ticket",
    "My Tickets",
  ]);
  await nav.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await nav.getByRole("link", { name: "AI Support" }).click();
  await expect(page).toHaveURL(/\/ai-support$/);
});
