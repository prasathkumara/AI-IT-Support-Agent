// End-to-end tests of the History Panel on the AI Support page: the list, the
// loading indicator, the empty state, and the error state with Retry.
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

// Newest first, as the real endpoint returns them. Counts of 1 and 2 cover
// both the singular and the plural wording.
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
  await expect(page).toHaveURL(/\/dashboard$/, { timeout: 30_000 });
}

/**
 * Open AI Support through the sidebar (no full reload, so the session stays).
 * The page renders one History Panel per screen width; the default desktop
 * viewport (1280px) shows the always-visible column.
 */
async function openAiSupport(page: Page) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "AI Support" })
    .click();
  await expect(page).toHaveURL(/\/ai-support/, { timeout: 30_000 });
}

const historyPanel = (page: Page) =>
  page.getByRole("region", { name: "Conversation history" });

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test("the list shows title, preview, message count and time in the mocked order", async ({
  page,
}) => {
  await mockBackend(page, (route) => json200(route, SUMMARIES));
  await signIn(page);
  await openAiSupport(page);

  const items = historyPanel(page).getByRole("button");
  await expect(items).toHaveCount(SUMMARIES.length);

  // Same order as the mocked response (newest first).
  await expect(items.nth(0)).toContainText("My VPN is not connecting");
  await expect(items.nth(1)).toContainText("Printer offline");
  await expect(items.nth(2)).toContainText("Untitled conversation");

  await expect(items.nth(0)).toContainText(
    "Check the portal address and retry.",
  );
  await expect(items.nth(0)).toContainText("2 messages");
  await expect(items.nth(0)).toContainText("5m ago");

  await expect(items.nth(1)).toContainText(
    "Restart the print spooler service.",
  );
  await expect(items.nth(1)).toContainText("4 messages");
  await expect(items.nth(1)).toContainText("3h ago");

  await expect(items.nth(2)).toContainText("Hello! How can I help?");
  await expect(items.nth(2)).toContainText("1 message");
  await expect(items.nth(2)).not.toContainText("1 messages");
  await expect(items.nth(2)).toContainText("3d ago");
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
  await openAiSupport(page);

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
  await openAiSupport(page);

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
  await openAiSupport(page);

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

const GREETING = /Hi! I'm your AI IT assistant/;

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

test("selecting an item shows the saved messages, no greeting or chips, and marks it current", async ({
  page,
}) => {
  await mockChatBackend(page);
  await signIn(page);
  await openAiSupport(page);

  // Before opening: the fresh chat has the greeting and suggestion chips.
  await expect(chatLog(page).getByText(GREETING)).toBeVisible();
  await expect(chatLog(page).getByRole("button").first()).toBeVisible();
  await expect(historyPanel(page).getByRole("button")).toHaveCount(
    SUMMARIES.length,
  );

  await vpnItem(page).click();

  // Saved messages replace the greeting.
  await expect(
    chatLog(page).getByText("Check the portal address and retry."),
  ).toBeVisible();
  await expect(
    chatLog(page).getByText("My VPN is not connecting", { exact: true }),
  ).toBeVisible();
  await expect(chatLog(page).getByText(GREETING)).toHaveCount(0);
  // Suggestion chips are buttons inside the log; there must be none now.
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
  await openAiSupport(page);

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
  await openAiSupport(page);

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
  await openAiSupport(page);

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

  await expect(chatLog(page).getByText(GREETING)).toBeVisible();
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
  await openAiSupport(page);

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

  test("the History button opens the panel and selecting an item closes it", async ({
    page,
  }) => {
    await mockChatBackend(page);
    await signIn(page);
    await page.goto("/ai-support");
    await page.waitForLoadState("networkidle");

    await expect(drawer(page)).toHaveCount(0);
    await page.getByRole("button", { name: "History", exact: true }).click();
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

    await page.getByRole("button", { name: "History", exact: true }).click();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
  });
});

test("the employee Sidebar shows exactly three links", async ({ page }) => {
  await mockChatBackend(page);
  await signIn(page);
  await openAiSupport(page);

  const links = page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link");
  await expect(links).toHaveCount(3);
  await expect(links.nth(0)).toHaveText("AI Support");
  await expect(links.nth(1)).toHaveText("Create Ticket");
  await expect(links.nth(2)).toHaveText("My Tickets");
});
