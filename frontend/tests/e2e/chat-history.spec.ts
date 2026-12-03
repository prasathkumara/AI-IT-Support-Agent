// End-to-end tests of the chat sidebar history on the AI Support page: the list,
// the loading indicator, the empty state, and the error state with Retry.
//
// New concept: `page.route(...)` intercepts the requests the browser sends to
// the API and answers them with canned data, so these tests need no FastAPI
// server or database. Because we write the answer, we can also make it slow
// (to see the loading state) or fail on purpose (to see the error state).
import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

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

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
};

interface Summary {
  id: string;
  title: string;
  preview: string;
  message_count: number;
  updated_at: string;
}

/** An ISO timestamp `minutesAgo` minutes in the past (UTC offset included). */
function ago(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

// Newest first, as the real endpoint returns them. The sidebar shows titles
// only, grouped by date.
const SUMMARIES: Summary[] = [
  {
    id: "conv-3",
    title: "My VPN is not connecting",
    preview: "Check the portal address and retry.",
    message_count: 2,
    updated_at: ago(5),
  },
  {
    id: "conv-2",
    title: "Printer offline",
    preview: "Restart the print spooler service.",
    message_count: 4,
    updated_at: ago(180),
  },
  {
    id: "conv-1",
    title: "Untitled conversation",
    preview: "Hello! How can I help?",
    message_count: 1,
    updated_at: ago(60 * 24 * 3),
  },
];

// ---------------------------------------------------------------------------
// Backend mock
// ---------------------------------------------------------------------------

/**
 * Answer the requests needed to sign in and open AI Support. The history
 * request is handed to `onHistory`, so each test decides what it returns.
 */
async function mockBackend(
  page: Page,
  onHistory: (route: Route, count: number) => Promise<void> | void,
  /**
   * Optional handler for any other request (e.g. `/conversations/...`).
   * Return `true` when it answered the request; otherwise the mock falls
   * through to its 404 "Not mocked" answer.
   */
  onOther?: (route: Route, request: Request) => Promise<boolean> | boolean,
): Promise<{ historyRequests: () => number }> {
  let historyCount = 0;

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
      if (method === "GET" && path === "/tickets") {
        return fulfill(200, []);
      }
      if (method === "GET" && path === "/conversations/history") {
        historyCount += 1;
        return onHistory(route, historyCount);
      }
      if (onOther && (await onOther(route, request))) return;

      return fulfill(404, { detail: "Not mocked" });
    },
  );

  return { historyRequests: () => historyCount };
}

const json200 = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, headers: CORS, json: body });

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

/** Sign in through the real login form; the backend answers are mocked. */
async function signIn(page: Page) {
  await page.goto("/login");
  // Let the dev server finish compiling and React attach its handlers.
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Work email").fill(EMPLOYEE.email);
  await page.getByLabel("Password").fill("Passw0rdOK");
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page).toHaveURL(/\/ai-support$/, { timeout: 30_000 });
}

const historyPanel = (page: Page) =>
  page.getByRole("region", { name: "Conversation history" });

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test("the list shows only the titles, in the mocked order", async ({
  page,
}) => {
  await mockBackend(page, (route) => json200(route, SUMMARIES));
  await signIn(page);

  const items = historyPanel(page).getByRole("button");
  await expect(items).toHaveCount(SUMMARIES.length);

  // Same order as the mocked response (newest first).
  await expect(items.nth(0)).toContainText("My VPN is not connecting");
  await expect(items.nth(1)).toContainText("Printer offline");
  await expect(items.nth(2)).toContainText("Untitled conversation");

  // Titles only: no preview text, message count or relative time.
  await expect(items.nth(0)).not.toContainText("portal address");
  await expect(items.nth(0)).not.toContainText("messages");
  await expect(items.nth(0)).not.toContainText("ago");

  // Items are grouped by date. (Only the 3-day-old chat has a stable group;
  // the other two may fall in "Today" or "Yesterday" depending on the clock.)
  await expect(
    historyPanel(page).getByRole("heading", { name: "Previous 7 days" }),
  ).toBeVisible();
});

test("a loading indicator shows while the history request is pending", async ({
  page,
}) => {
  // The mocked answer waits until the test calls `release()`.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await mockBackend(page, async (route) => {
    await gate;
    await json200(route, SUMMARIES);
  });
  await signIn(page);

  await expect(
    historyPanel(page).getByRole("status").filter({
      hasText: "Loading conversation history",
    }),
  ).toBeAttached();
  await expect(historyPanel(page).getByRole("button")).toHaveCount(0);

  release();
  await expect(historyPanel(page).getByRole("button")).toHaveCount(
    SUMMARIES.length,
  );
  await expect(
    historyPanel(page).getByRole("status").filter({
      hasText: "Loading conversation history",
    }),
  ).toHaveCount(0);
});

test("an empty history shows the empty state", async ({ page }) => {
  await mockBackend(page, (route) => json200(route, []));
  await signIn(page);

  await expect(
    historyPanel(page).getByText("No previous conversations yet"),
  ).toBeVisible();
  await expect(historyPanel(page).getByRole("button")).toHaveCount(0);
  await expect(historyPanel(page).getByRole("alert")).toHaveCount(0);
});

test("a failed history request shows an error with Retry that recovers", async ({
  page,
}) => {
  // Requests fail with a 500 until `healthy` is set, then succeed. (A flag is
  // used instead of "fail only the first request" because React dev mode runs
  // the mount effect twice, so the page may send two requests on load.)
  let healthy = false;
  const mock = await mockBackend(page, (route) =>
    !healthy
      ? route.fulfill({
          status: 500,
          headers: CORS,
          json: { detail: "Database unavailable" },
        })
      : json200(route, SUMMARIES),
  );
  await signIn(page);

  const alert = historyPanel(page).getByRole("alert");
  await expect(alert).toBeVisible();
  const retry = alert.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(
    historyPanel(page).getByText("No previous conversations yet"),
  ).toHaveCount(0);
  const requestsBeforeRetry = mock.historyRequests();

  healthy = true;
  await retry.click();

  await expect(historyPanel(page).getByRole("alert")).toHaveCount(0);
  await expect(
    historyPanel(page).getByRole("button", {
      name: /My VPN is not connecting/,
    }),
  ).toBeVisible();
  await expect(historyPanel(page).getByRole("button")).toHaveCount(
    SUMMARIES.length,
  );
  expect(mock.historyRequests()).toBe(requestsBeforeRetry + 1);
});

// ---------------------------------------------------------------------------
// Opening and continuing a saved conversation (task 10.2)
// ---------------------------------------------------------------------------

/** A backend conversation body, in the shape `GET /conversations/{id}` returns. */
function convoBody(
  id: string,
  messages: { role: "user" | "assistant"; content: string }[],
) {
  const now = new Date().toISOString();
  return {
    id,
    employee_id: EMPLOYEE.email,
    status: "active",
    messages: messages.map((m) => ({ ...m, created_at: now })),
    created_at: now,
    updated_at: now,
    message_count: messages.length,
  };
}

const SAVED_VPN = [
  { role: "user" as const, content: "My VPN is not connecting" },
  {
    role: "assistant" as const,
    content: "Check the portal address and retry.",
  },
];

// The empty state of a new chat (there is no greeting message any more).
const EMPTY_HEADING = "How can I help you today?";
const emptyHeading = (page: Page) =>
  page.getByRole("heading", { name: EMPTY_HEADING });
const exampleCards = (page: Page) =>
  page.getByRole("list", { name: "Suggested questions" }).getByRole("button");

/**
 * Mock for the open-and-continue tests:
 *  - GET  /conversations/conv-3          -> the saved VPN chat
 *  - GET  /conversations/conv-2          -> `conv2Status` (200 or 404)
 *  - POST /conversations/{id}/messages   -> a canned AI reply
 * Every POST to a /conversations URL is recorded in `posts` ("POST /path").
 */
async function mockChatBackend(
  page: Page,
  conv2Status: 200 | 404 = 200,
  /** When given, the AI reply is held back until this promise resolves. */
  replyGate?: Promise<void>,
) {
  const posts: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().startsWith(API + "/")) {
      return;
    }
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/conversations")) posts.push(`POST ${path}`);
  });

  const mock = await mockBackend(
    page,
    (route) => json200(route, SUMMARIES),
    async (route, request) => {
      const method = request.method();
      const path = new URL(request.url()).pathname;

      if (method === "GET" && path === "/conversations/conv-3") {
        await json200(route, convoBody("conv-3", SAVED_VPN));
        return true;
      }
      if (method === "GET" && path === "/conversations/conv-2") {
        if (conv2Status === 404) {
          await route.fulfill({
            status: 404,
            headers: CORS,
            json: { detail: "Conversation not found" },
          });
        } else {
          await json200(
            route,
            convoBody("conv-2", [
              { role: "user", content: "Printer offline" },
              { role: "assistant", content: "Restart the print spooler." },
            ]),
          );
        }
        return true;
      }
      const chat = path.match(/^\/conversations\/([^/]+)\/messages$/);
      if (method === "POST" && chat) {
        const { content } = request.postDataJSON() as { content: string };
        if (replyGate) await replyGate;
        await json200(
          route,
          convoBody(chat[1], [
            ...(chat[1] === "conv-3" ? SAVED_VPN : []),
            { role: "user", content },
            { role: "assistant", content: "Try the backup gateway address." },
          ]),
        );
        return true;
      }
      if (method === "POST" && path === "/conversations") {
        await route.fulfill({
          status: 201,
          headers: CORS,
          json: convoBody("conv-new", []),
        });
        return true;
      }
      return false;
    },
  );
  return { ...mock, posts };
}

const vpnItem = (page: Page) =>
  historyPanel(page).getByRole("button", { name: /My VPN is not connecting/ });
const printerItem = (page: Page) =>
  historyPanel(page).getByRole("button", { name: /Printer offline/ });
const chatLog = (page: Page) => page.getByRole("log");

test("selecting an item shows the saved messages, no empty state or example cards, and marks it current", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);

  // Before opening: the fresh chat shows the empty state with five example cards.
  await expect(emptyHeading(page)).toBeVisible();
  await expect(exampleCards(page)).toHaveCount(5);
  await expect(historyPanel(page).getByRole("button")).toHaveCount(
    SUMMARIES.length,
  );

  await vpnItem(page).click();

  // Saved messages replace the empty state.
  await expect(
    chatLog(page).getByText("Check the portal address and retry."),
  ).toBeVisible();
  await expect(
    chatLog(page).getByText("My VPN is not connecting", { exact: true }),
  ).toBeVisible();
  await expect(emptyHeading(page)).toHaveCount(0);
  await expect(exampleCards(page)).toHaveCount(0);
  // Example cards are buttons inside the log; there must be none now.
  await expect(chatLog(page).getByRole("button")).toHaveCount(0);

  // Only the opened item is marked current.
  await expect(vpnItem(page)).toHaveAttribute("aria-current", "true");
  await expect(printerItem(page)).not.toHaveAttribute("aria-current", "true");
  await expect(historyPanel(page).locator('[aria-current="true"]')).toHaveCount(
    1,
  );
});

test("the next message goes to the same conversation id and the resolution question follows", async ({
  page,
}) => {
  const mock = await mockChatBackend(page);
  await signIn(page);

  await vpnItem(page).click();
  await expect(vpnItem(page)).toHaveAttribute("aria-current", "true");

  const input = page.getByLabel("Message the AI assistant");
  await input.fill("It still fails");
  await input.press("Enter");

  await expect(
    chatLog(page).getByText("Try the backup gateway address."),
  ).toBeVisible();
  await expect(
    chatLog(page).getByText("Did this solve your issue?").first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Yes, it works" }),
  ).toBeVisible();

  // Same id, and no new conversation was created.
  expect(mock.posts).toEqual(["POST /conversations/conv-3/messages"]);
  expect(mock.posts).not.toContain("POST /conversations");
});

test("a 404 when opening shows an error, keeps the current chat, and refreshes the history", async ({
  page,
}) => {
  const mock = await mockChatBackend(page, 404);
  await signIn(page);

  // Open a good conversation first, so "unchanged" means something.
  await vpnItem(page).click();
  await expect(vpnItem(page)).toHaveAttribute("aria-current", "true");
  const requestsBefore = mock.historyRequests();

  await printerItem(page).click();

  await expect(
    historyPanel(page).getByRole("alert").filter({ hasText: "HTTP 404" }),
  ).toBeVisible();
  // The earlier chat is still displayed and still current.
  await expect(
    chatLog(page).getByText("Check the portal address and retry."),
  ).toBeVisible();
  await expect(vpnItem(page)).toHaveAttribute("aria-current", "true");
  await expect(printerItem(page)).not.toHaveAttribute("aria-current", "true");

  // A 404 triggers one more history request.
  await expect.poll(() => mock.historyRequests()).toBe(requestsBefore + 1);
});

test("history is requested again after an AI reply, and New chat clears the current marking", async ({
  page,
}) => {
  const mock = await mockChatBackend(page);
  await signIn(page);

  await vpnItem(page).click();
  await expect(vpnItem(page)).toHaveAttribute("aria-current", "true");
  const requestsBeforeReply = mock.historyRequests();

  const input = page.getByLabel("Message the AI assistant");
  await input.fill("It still fails");
  await input.press("Enter");
  await expect(
    chatLog(page).getByText("Try the backup gateway address."),
  ).toBeVisible();
  await expect
    .poll(() => mock.historyRequests())
    .toBeGreaterThan(requestsBeforeReply);

  await page.getByRole("button", { name: "New chat", exact: true }).click();

  await expect(emptyHeading(page)).toBeVisible();
  await expect(historyPanel(page).locator('[aria-current="true"]')).toHaveCount(
    0,
  );
});

// ---------------------------------------------------------------------------
// Busy state, mobile panel, and Sidebar (task 10.3)
// ---------------------------------------------------------------------------

test("history items are disabled while a reply is pending and enabled afterwards", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await mockChatBackend(page, 200, gate);
  await signIn(page);

  const items = historyPanel(page).getByRole("button");
  await expect(items).toHaveCount(SUMMARIES.length);
  for (let i = 0; i < SUMMARIES.length; i++) {
    await expect(items.nth(i)).toBeEnabled();
  }

  const input = page.getByLabel("Message the AI assistant");
  await input.fill("My VPN is not connecting");
  await input.press("Enter");

  // The reply is held back, so the chat is busy: every item is disabled.
  for (let i = 0; i < SUMMARIES.length; i++) {
    await expect(items.nth(i)).toBeDisabled();
  }

  release();
  await expect(
    chatLog(page).getByText("Try the backup gateway address."),
  ).toBeVisible();
  for (let i = 0; i < SUMMARIES.length; i++) {
    await expect(items.nth(i)).toBeEnabled();
  }
});

test.describe("at a 600px-wide viewport", () => {
  test.use({ viewport: { width: 600, height: 900 } });

  const drawer = (page: Page) =>
    page.getByRole("dialog", { name: "Conversation history" });

  test("the menu button opens the history dialog and selecting an item closes it", async ({
    page,
  }) => {
    await mockChatBackend(page);
    await signIn(page);
    await page.goto("/ai-support");
    await page.waitForLoadState("networkidle");

    await expect(drawer(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Open sidebar" }).click();
    await expect(drawer(page)).toBeVisible();
    await expect(
      drawer(page).getByRole("button", { name: /Printer offline/ }),
    ).toBeVisible();

    await drawer(page)
      .getByRole("button", { name: /My VPN is not connecting/ })
      .click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(
      chatLog(page).getByText("Check the portal address and retry."),
    ).toBeVisible();
  });

  test("Escape closes the panel", async ({ page }) => {
    await mockChatBackend(page);
    await signIn(page);
    await page.goto("/ai-support");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Open sidebar" }).click();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------
// One sidebar, two views (chats / modules)
// ---------------------------------------------------------------------------

const logoToggle = (page: Page) =>
  page.getByRole("button", { name: "Switch between chats and modules" });
const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

test("the chat page has no app header and no main nav until the logo is clicked", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);

  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(mainNav(page)).toHaveCount(0);
  await expect(historyPanel(page)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New chat", exact: true }),
  ).toBeVisible();
  await expect(logoToggle(page)).toHaveAttribute("aria-pressed", "false");
});

test("the logo toggles between the chats view and the modules view", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);

  await logoToggle(page).click();
  await expect(logoToggle(page)).toHaveAttribute("aria-pressed", "true");
  await expect(historyPanel(page)).toHaveCount(0);
  await expect(mainNav(page)).toBeVisible();
  // Home, Create Ticket and My Tickets are links; AI Support is a button that
  // returns to the chats view because the user is already on that page.
  await expect(mainNav(page).getByRole("listitem")).toHaveText([
    "Home",
    "AI Support",
    "Create Ticket",
    "My Tickets",
  ]);
  await expect(
    mainNav(page).getByRole("link", { name: "Home" }),
  ).toHaveAttribute("href", "/dashboard");
  await expect(
    mainNav(page).getByRole("link", { name: "Create Ticket" }),
  ).toHaveAttribute("href", "/tickets/new");
  await expect(
    mainNav(page).getByRole("link", { name: "My Tickets" }),
  ).toHaveAttribute("href", "/tickets");

  await logoToggle(page).click();
  await expect(logoToggle(page)).toHaveAttribute("aria-pressed", "false");
  await expect(mainNav(page)).toHaveCount(0);
  await expect(historyPanel(page)).toBeVisible();
});

test("Back to chats and the AI Support item return to the chats view", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);

  await logoToggle(page).click();
  await page.getByRole("button", { name: "Back to chats" }).click();
  await expect(mainNav(page)).toHaveCount(0);
  await expect(historyPanel(page)).toBeVisible();

  await logoToggle(page).click();
  await mainNav(page).getByRole("button", { name: "AI Support" }).click();
  await expect(mainNav(page)).toHaveCount(0);
  await expect(historyPanel(page)).toBeVisible();
  await expect(page).toHaveURL(/\/ai-support$/);
});

test("Home in the modules view opens the dashboard", async ({ page }) => {
  await mockChatBackend(page);
  await signIn(page);

  await logoToggle(page).click();
  await mainNav(page).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  // Other employee pages keep the app shell.
  await expect(page.getByRole("banner")).toHaveCount(1);
});

test("Hide sidebar collapses the sidebar and Show sidebar brings it back", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);

  await expect(page.getByRole("button", { name: "Show sidebar" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(historyPanel(page)).toHaveCount(0);
  await expect(logoToggle(page)).toHaveCount(0);
  await expect(emptyHeading(page)).toBeVisible();

  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(historyPanel(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Show sidebar" })).toHaveCount(
    0,
  );
});

test("the sidebar profile menu shows the user and signs out in both views", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);

  const profile = page.getByRole("button", { name: "Open profile menu" });
  await expect(profile).toContainText("Alex Morgan");
  await expect(profile).toContainText("alex@contoso.com");
  await expect(page.getByText("Need urgent help? ext. 4357")).toBeVisible();

  await logoToggle(page).click();
  await expect(profile).toBeVisible();
  await expect(page.getByText("Need urgent help? ext. 4357")).toBeVisible();
  await profile.click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test.describe("mobile sidebar drawer views", () => {
  test.use({ viewport: { width: 600, height: 900 } });

  test("the drawer toggles to the modules view and the top bar starts a new chat", async ({
    page,
  }) => {
    await mockChatBackend(page);
    await signIn(page);
    await page.waitForLoadState("networkidle");

    // Slim top bar instead of a desktop sidebar.
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(logoToggle(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Open sidebar" }).click();
    const drawer = page.getByRole("dialog", { name: "Conversation history" });
    await expect(drawer).toBeVisible();
    await drawer
      .getByRole("button", { name: "Switch between chats and modules" })
      .click();
    await expect(
      drawer.getByRole("navigation", { name: "Main" }),
    ).toBeVisible();
    await drawer.getByRole("link", { name: "Home" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto("/ai-support");
    await page.waitForLoadState("networkidle");
    // The top-bar New chat icon button works without opening the drawer.
    await page.getByRole("button", { name: "New chat", exact: true }).click();
    await expect(emptyHeading(page)).toBeVisible();
  });
});

test("employee pages show the four main nav links and Home opens the dashboard", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);
  await page.goto("/tickets");

  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText([
    "Home",
    "AI Support",
    "Create Ticket",
    "My Tickets",
  ]);
  await nav.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});
