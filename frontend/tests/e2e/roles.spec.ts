// End-to-end tests for real authentication and role-based access.
//
// New concept: network mocking. Instead of needing a running FastAPI backend,
// each test uses `page.route(...)` to intercept every request the browser makes
// to the backend URL and answer it with a canned response. That makes the tests
// fast, repeatable, and lets us force rare cases (401, 403, 409, server down)
// that are hard to trigger against a real server.
//
// Every test builds its own mock (see `mockBackend`) and its own browser
// context, so the tests are independent and can run in any order.
import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

// ---------------------------------------------------------------------------
// Test data and helpers
// ---------------------------------------------------------------------------

const API = (
  process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");
const SESSION_KEY = "aits.auth.session";

const EMPLOYEE = {
  id: "u-emp",
  name: "Alex Morgan",
  email: "alex@contoso.com",
  role: "employee",
};
const ADMIN = {
  id: "u-adm",
  name: "Jordan Lee",
  email: "admin@contoso.com",
  role: "admin",
};
type TestUser = typeof EMPLOYEE | typeof ADMIN;

const EMPLOYEE_NAV = ["Home", "AI Support", "Create Ticket", "My Tickets"];
const ADMIN_NAV = ["Overview", "All Tickets", "Knowledge Base"];

const TICKET = {
  id: "TICKET-1",
  requester_name: EMPLOYEE.name,
  requester_email: EMPLOYEE.email,
  subject: "VPN keeps disconnecting",
  category: "Network",
  priority: "High",
  status: "Open",
  description: "It drops every few minutes.",
  assignee_name: null,
  assignee_email: null,
  resolved_at: null,
  created_at: "2026-01-05T09:30:00.000Z",
};

interface Reply {
  status: number;
  body?: unknown;
  /** Wait for this promise before answering (to hold a request "pending"). */
  gate?: Promise<void>;
}
type Handler = Reply | "abort" | ((req: RecordedCall) => Reply | "abort");

interface RecordedCall {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
}

// Safe defaults so pages that load lists never need a real backend.
const DEFAULTS: Record<string, Reply> = {
  "GET /tickets": { status: 200, body: [] },
  "GET /tickets/all": { status: 200, body: [] },
  "GET /conversations": { status: 200, body: [] },
  "GET /conversations/history": { status: 200, body: [] },
  "GET /knowledge": { status: 200, body: [] },
};

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
};

/**
 * Intercept every request to the backend. `handlers` is keyed like
 * "POST /auth/login". Returns the list of recorded calls so tests can assert
 * on how many requests were made and what they contained.
 */
async function mockBackend(
  page: Page,
  handlers: Record<string, Handler> = {},
): Promise<RecordedCall[]> {
  const calls: RecordedCall[] = [];
  await page.route(
    (url) => url.href.startsWith(API + "/"),
    async (route: Route, request: Request) => {
      if (request.method() === "OPTIONS") {
        await route.fulfill({ status: 204, headers: CORS });
        return;
      }
      const path = new URL(request.url()).pathname;
      let body: unknown = null;
      try {
        body = request.postDataJSON();
      } catch {
        body = request.postData();
      }
      const call: RecordedCall = {
        method: request.method(),
        path,
        headers: request.headers(),
        body,
      };
      calls.push(call);

      const handler =
        handlers[`${call.method} ${path}`] ??
        DEFAULTS[`${call.method} ${path}`];
      const resolved = typeof handler === "function" ? handler(call) : handler;
      if (!resolved) {
        await route.fulfill({
          status: 404,
          headers: CORS,
          json: { detail: "Not mocked" },
        });
        return;
      }
      if (resolved === "abort") {
        await route.abort("connectionrefused");
        return;
      }
      if (resolved.gate) await resolved.gate;
      await route.fulfill({
        status: resolved.status,
        headers: CORS,
        ...(resolved.body === undefined ? {} : { json: resolved.body }),
      });
    },
  );
  return calls;
}

const callsTo = (calls: RecordedCall[], method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);

/** A promise we resolve by hand, to hold a mocked response back. */
function makeGate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

/**
 * Pre-load a signed-in session into localStorage before the app starts.
 * A sessionStorage flag makes it happen only once per tab, so signing out
 * (which clears localStorage) is not undone by the next page load.
 */
async function seedSession(
  page: Page,
  user: TestUser,
  token = `token-${user.role}`,
) {
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        sessionStorage.setItem("seeded", "1");
        localStorage.setItem(key, value);
      }
    },
    [SESSION_KEY, JSON.stringify({ token, user })],
  );
}

const readSession = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  }, SESSION_KEY);

/**
 * Navigate and wait for the network to go quiet, so React has hydrated and a
 * click on the form is handled by React instead of submitting as plain HTML.
 */
async function gotoAndSettle(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });
const banner = (page: Page) => page.getByRole("banner");

// ---------------------------------------------------------------------------
// Registration screen (Requirement 7)
// ---------------------------------------------------------------------------

test.describe("register screen", () => {
  async function fillRegistration(
    page: Page,
    v: {
      name?: string;
      email?: string;
      password?: string;
      confirm?: string;
    } = {},
  ) {
    await page.getByLabel("Full name").fill(v.name ?? "Sam Patel");
    await page.getByLabel("Work email").fill(v.email ?? "sam@contoso.com");
    await page
      .getByLabel("Password", { exact: true })
      .fill(v.password ?? "Passw0rdOK");
    await page
      .getByLabel("Confirm password")
      .fill(v.confirm ?? v.password ?? "Passw0rdOK");
  }
  const submit = (page: Page) =>
    page.getByRole("button", { name: /Create account|Creating account/ });

  test("shows the four fields, masked passwords, submit button and a sign-in link", async ({
    page,
  }) => {
    await mockBackend(page);
    await gotoAndSettle(page, "/register");

    await expect(page.getByLabel("Full name")).toBeVisible();
    await expect(page.getByLabel("Work email")).toBeVisible();
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
      "type",
      "password",
    );
    await expect(page.getByLabel("Confirm password")).toHaveAttribute(
      "type",
      "password",
    );
    await expect(submit(page)).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
  });

  const invalidCases: {
    title: string;
    values: Parameters<typeof fillRegistration>[1];
    error: RegExp;
  }[] = [
    {
      title: "blank full name",
      values: { name: "   " },
      error: /Full name is required/,
    },
    {
      title: "full name over 100 characters",
      values: { name: "A".repeat(101) },
      error: /at most 100 characters/,
    },
    {
      title: "badly formatted email",
      values: { email: "not-an-email" },
      error: /valid email address/,
    },
    {
      title: "email over 254 characters",
      values: { email: `${"a".repeat(250)}@x.com` },
      error: /at most 254 characters/,
    },
    {
      title: "password with no digit",
      values: { password: "NoDigitsHere" },
      error: /8 to 128 characters/,
    },
    {
      title: "password with no letter",
      values: { password: "12345678" },
      error: /8 to 128 characters/,
    },
    {
      title: "password shorter than 8",
      values: { password: "Ab1" },
      error: /8 to 128 characters/,
    },
    {
      title: "mismatched confirm password",
      values: { password: "Passw0rdOK", confirm: "Passw0rdNO" },
      error: /do not match/,
    },
  ];

  for (const { title, values, error } of invalidCases) {
    test(`${title} shows a field error and makes no API call`, async ({
      page,
    }) => {
      const calls = await mockBackend(page);
      await gotoAndSettle(page, "/register");
      await fillRegistration(page, values);
      await submit(page).click();

      await expect(
        page.getByRole("alert").filter({ hasText: error }),
      ).toBeVisible();
      expect(callsTo(calls, "POST", "/auth/register")).toHaveLength(0);
      // The name is kept (only password fields may be cleared).
      if (values?.name === undefined)
        await expect(page.getByLabel("Full name")).toHaveValue("Sam Patel");
    });
  }

  test("sends exactly one request while pending and disables the button", async ({
    page,
  }) => {
    const gate = makeGate();
    const calls = await mockBackend(page, {
      "POST /auth/register": {
        status: 201,
        body: { ...EMPLOYEE },
        gate: gate.promise,
      },
    });
    await gotoAndSettle(page, "/register");
    await fillRegistration(page);
    await submit(page).click();

    await expect(
      page.getByRole("button", { name: /Creating account/ }),
    ).toBeDisabled();
    // Extra attempts while pending (Enter key in a field) must not send again.
    await page
      .getByLabel("Work email")
      .press("Enter", { noWaitAfter: true })
      .catch(() => undefined);
    await page.waitForTimeout(200);
    expect(callsTo(calls, "POST", "/auth/register")).toHaveLength(1);

    gate.release();
    await expect(page.getByText(/Account created/)).toBeVisible();
  });

  test("201 shows a success message, then redirects to the login screen", async ({
    page,
  }) => {
    const calls = await mockBackend(page, {
      "POST /auth/register": { status: 201, body: { ...EMPLOYEE } },
    });
    await gotoAndSettle(page, "/register");
    await fillRegistration(page, {
      name: "  Alex Morgan  ",
      email: "alex@contoso.com",
    });
    await submit(page).click();

    await expect(page.getByText(/Account created/)).toBeVisible();
    // 1.5 s redirect delay plus a possible cold `next dev` compile of /login.
    await expect(page).toHaveURL(/\/login$/, { timeout: 10_000 });

    const [call] = callsTo(calls, "POST", "/auth/register");
    expect(call.body).toEqual({
      name: "Alex Morgan",
      email: "alex@contoso.com",
      password: "Passw0rdOK",
    });
  });

  test("409 shows the duplicate-email message, keeps the values and re-enables submit", async ({
    page,
  }) => {
    await mockBackend(page, {
      "POST /auth/register": {
        status: 409,
        body: { detail: "Email already registered" },
      },
    });
    await gotoAndSettle(page, "/register");
    await fillRegistration(page);
    await submit(page).click();

    await expect(
      page.getByText("An account with this email already exists"),
    ).toBeVisible();
    await expect(page.getByLabel("Full name")).toHaveValue("Sam Patel");
    await expect(page.getByLabel("Work email")).toHaveValue("sam@contoso.com");
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Confirm password")).toHaveValue("");
    await expect(submit(page)).toBeEnabled();
  });

  test("422 maps each returned field error next to its field", async ({
    page,
  }) => {
    await mockBackend(page, {
      "POST /auth/register": {
        status: 422,
        body: {
          detail: [
            {
              loc: ["body", "email"],
              msg: "Server says the email is invalid",
              type: "value_error",
            },
            {
              loc: ["body", "name"],
              msg: "Server says the name is invalid",
              type: "value_error",
            },
          ],
        },
      },
    });
    await gotoAndSettle(page, "/register");
    await fillRegistration(page);
    await submit(page).click();

    await expect(page.locator("#email-error")).toHaveText(
      /Server says the email is invalid/,
    );
    await expect(page.locator("#name-error")).toHaveText(
      /Server says the name is invalid/,
    );
    await expect(page.getByLabel("Full name")).toHaveValue("Sam Patel");
    await expect(submit(page)).toBeEnabled();
  });

  test("a network failure shows a generic error and keeps the values", async ({
    page,
  }) => {
    await mockBackend(page, { "POST /auth/register": "abort" });
    await gotoAndSettle(page, "/register");
    await fillRegistration(page);
    await submit(page).click();

    await expect(
      page.getByText("Registration could not be completed. Please try again."),
    ).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveValue("sam@contoso.com");
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
    await expect(submit(page)).toBeEnabled();
  });
});

// ---------------------------------------------------------------------------
// Login screen (Requirement 8.1 - 8.9)
// ---------------------------------------------------------------------------

test.describe("login screen", () => {
  const submit = (page: Page) =>
    page.getByRole("button", { name: /^Sign in|Signing in/ });

  test("shows email, masked password, submit and a link to register", async ({
    page,
  }) => {
    await mockBackend(page);
    await gotoAndSettle(page, "/login");

    await expect(page.getByLabel("Work email")).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveAttribute(
      "type",
      "password",
    );
    await expect(submit(page)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Create an account" }),
    ).toHaveAttribute("href", "/register");
  });

  test("blank fields show errors next to each field and make no API call", async ({
    page,
  }) => {
    const calls = await mockBackend(page);
    await gotoAndSettle(page, "/login");
    await submit(page).click();

    await expect(page.locator("#email-error")).toHaveText(/Email is required/);
    await expect(page.locator("#password-error")).toHaveText(
      /Password is required/,
    );
    expect(callsTo(calls, "POST", "/auth/login")).toHaveLength(0);
  });

  test("a whitespace-only password counts as blank and the email value is kept", async ({
    page,
  }) => {
    const calls = await mockBackend(page);
    await gotoAndSettle(page, "/login");
    await page.getByLabel("Work email").fill("alex@contoso.com");
    await page.getByLabel("Password").fill("   ");
    await submit(page).click();

    await expect(page.locator("#password-error")).toBeVisible();
    await expect(page.locator("#email-error")).toHaveCount(0);
    await expect(page.getByLabel("Work email")).toHaveValue("alex@contoso.com");
    expect(callsTo(calls, "POST", "/auth/login")).toHaveLength(0);
  });

  test("success saves token and profile in localStorage and sends an employee to /ai-support", async ({
    page,
  }) => {
    const calls = await mockBackend(page, {
      "POST /auth/login": {
        status: 200,
        body: { access_token: "tok-emp", token_type: "bearer", user: EMPLOYEE },
      },
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await gotoAndSettle(page, "/login");
    await page.getByLabel("Work email").fill("alex@contoso.com");
    await page.getByLabel("Password").fill("Passw0rdOK");
    await submit(page).click();

    await expect(page).toHaveURL(/\/ai-support$/);
    expect(await readSession(page)).toEqual({
      token: "tok-emp",
      user: EMPLOYEE,
    });
    expect(callsTo(calls, "POST", "/auth/login")[0].body).toEqual({
      email: "alex@contoso.com",
      password: "Passw0rdOK",
    });
  });

  test("success sends an admin to /admin (role comes from the server, not the email)", async ({
    page,
  }) => {
    await mockBackend(page, {
      // An ordinary-looking email: only the server's profile says "admin".
      "POST /auth/login": {
        status: 200,
        body: { access_token: "tok-adm", token_type: "bearer", user: ADMIN },
      },
    });
    await gotoAndSettle(page, "/login");
    await page.getByLabel("Work email").fill("someone@contoso.com");
    await page.getByLabel("Password").fill("Passw0rdOK");
    await submit(page).click();

    await expect(page).toHaveURL(/\/admin$/);
    expect((await readSession(page)).user.role).toBe("admin");
  });

  test("401 shows the generic message, clears the password, keeps the email, stores nothing", async ({
    page,
  }) => {
    await mockBackend(page, {
      "POST /auth/login": {
        status: 401,
        body: { detail: "Invalid email or password" },
      },
    });
    await gotoAndSettle(page, "/login");
    await page.getByLabel("Work email").fill("alex@contoso.com");
    await page.getByLabel("Password").fill("wrongpass1");
    await submit(page).click();

    await expect(
      page.getByRole("alert").filter({ hasText: "Invalid email or password" }),
    ).toBeVisible();
    await expect(page.getByLabel("Password")).toHaveValue("");
    await expect(page.getByLabel("Work email")).toHaveValue("alex@contoso.com");
    await expect(page).toHaveURL(/\/login$/);
    expect(await readSession(page)).toBeNull();
  });

  test("an unreachable backend shows the unavailable message and keeps both fields", async ({
    page,
  }) => {
    await mockBackend(page, { "POST /auth/login": "abort" });
    await gotoAndSettle(page, "/login");
    await page.getByLabel("Work email").fill("alex@contoso.com");
    await page.getByLabel("Password").fill("Passw0rdOK");
    await submit(page).click();

    await expect(
      page.getByText(/Sign-in is currently unavailable/),
    ).toBeVisible();
    await expect(page.getByLabel("Work email")).toHaveValue("alex@contoso.com");
    await expect(page.getByLabel("Password")).toHaveValue("Passw0rdOK");
    await expect(submit(page)).toBeEnabled();
    expect(await readSession(page)).toBeNull();
  });

  test("a signed-in user opening /login is redirected to their dashboard", async ({
    page,
  }) => {
    await seedSession(page, ADMIN);
    await mockBackend(page, { "GET /auth/me": { status: 200, body: ADMIN } });
    await page.goto("/login");
    await expect(page).toHaveURL(/\/admin$/);
  });
});

// ---------------------------------------------------------------------------
// Session handling (Requirement 8.10 - 8.13, 9.11, 9.13)
// ---------------------------------------------------------------------------

test.describe("session", () => {
  test("the token is sent on protected calls and omitted on login", async ({
    page,
  }) => {
    const calls = await mockBackend(page, {
      "POST /auth/login": {
        status: 200,
        body: { access_token: "tok-emp", token_type: "bearer", user: EMPLOYEE },
      },
    });
    await gotoAndSettle(page, "/login");
    await page.getByLabel("Work email").fill("alex@contoso.com");
    await page.getByLabel("Password").fill("Passw0rdOK");
    await page.getByRole("button", { name: /^Sign in/ }).click();
    await expect(page).toHaveURL(/\/ai-support$/);
    // The chat sidebar loads the history as soon as the page opens.
    await expect
      .poll(() => callsTo(calls, "GET", "/conversations/history").length)
      .toBeGreaterThan(0);
    // A normal AppShell page (direct navigation) also sends the token.
    await page.goto("/tickets");
    await expect
      .poll(() => callsTo(calls, "GET", "/tickets").length)
      .toBeGreaterThan(0);

    expect(
      callsTo(calls, "POST", "/auth/login")[0].headers["authorization"],
    ).toBeUndefined();
    for (const call of [
      ...callsTo(calls, "GET", "/conversations/history"),
      ...callsTo(calls, "GET", "/tickets"),
    ]) {
      expect(call.headers["authorization"]).toBe("Bearer tok-emp");
    }
  });

  test("the token is omitted on register even while a session exists", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE, "tok-seeded");
    const calls = await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
      "POST /auth/register": { status: 201, body: EMPLOYEE },
    });
    await gotoAndSettle(page, "/register");
    // The restore call proves the session exists and carries the token.
    await expect.poll(() => callsTo(calls, "GET", "/auth/me").length).toBe(1);
    expect(callsTo(calls, "GET", "/auth/me")[0].headers["authorization"]).toBe(
      "Bearer tok-seeded",
    );

    await page.getByLabel("Full name").fill("Sam Patel");
    await page.getByLabel("Work email").fill("sam@contoso.com");
    await page.getByLabel("Password", { exact: true }).fill("Passw0rdOK");
    await page.getByLabel("Confirm password").fill("Passw0rdOK");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/Account created/)).toBeVisible();

    expect(
      callsTo(calls, "POST", "/auth/register")[0].headers["authorization"],
    ).toBeUndefined();
  });

  test("a stored token is restored through GET /auth/me and the profile is replaced", async ({
    page,
  }) => {
    await seedSession(
      page,
      { ...EMPLOYEE, name: "Old Name" } as TestUser,
      "tok-old",
    );
    const gate = makeGate();
    const calls = await mockBackend(page, {
      "GET /auth/me": {
        status: 200,
        body: { ...EMPLOYEE, name: "Fresh Name" },
        gate: gate.promise,
      },
    });
    await page.goto("/dashboard");

    // While restoring: a loading indicator, no navigation, no stale name.
    await expect(
      page.getByRole("status").filter({ hasText: "Loading your workspace" }),
    ).toBeAttached();
    await expect(mainNav(page)).toHaveCount(0);
    await expect(page.getByText("Old Name")).toHaveCount(0);

    gate.release();
    await expect(banner(page).getByText("Fresh Name")).toBeVisible();
    expect(callsTo(calls, "GET", "/auth/me")[0].headers["authorization"]).toBe(
      "Bearer tok-old",
    );
    expect((await readSession(page)).user.name).toBe("Fresh Name");
  });

  test("a 401 from /auth/me clears the session and redirects to login", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 401, body: { detail: "Not authenticated" } },
    });
    await page.goto("/dashboard");

    await expect(page).toHaveURL(/\/login$/, { timeout: 2_000 });
    expect(await readSession(page)).toBeNull();
  });

  test("a 401 from a protected call while signed in clears the session and redirects to login", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
      "GET /tickets": { status: 401, body: { detail: "Not authenticated" } },
    });
    await page.goto("/dashboard");

    await expect(page).toHaveURL(/\/login$/);
    expect(await readSession(page)).toBeNull();
  });

  test("a 403 shows a permission toast, keeps the page and the entered data", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
      "POST /tickets": { status: 403, body: { detail: "Forbidden" } },
    });
    await page.goto("/tickets/new");
    await page.getByLabel("Subject").fill("Printer is jammed");
    await page.getByLabel("Description").fill("Paper stuck in tray 2.");
    await page.getByRole("button", { name: "Submit ticket" }).click();

    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "You don't have permission to do that." }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/tickets\/new$/);
    await expect(page.getByLabel("Subject")).toHaveValue("Printer is jammed");
    expect((await readSession(page)).token).toBe("token-employee");
  });

  test("sign out clears the session and goes to login", async ({ page }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await page.goto("/dashboard");

    await page.getByRole("button", { name: "Open profile menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await readSession(page)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// App shell and role-based UI (Requirement 9)
// ---------------------------------------------------------------------------

test.describe("app shell", () => {
  test("an employee sees exactly four employee links and no admin link", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await page.goto("/dashboard");

    const links = mainNav(page).getByRole("link");
    await expect(links).toHaveCount(4);
    await expect(links).toHaveText(EMPLOYEE_NAV);
    await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  });

  test("an admin sees exactly three admin links and no employee link", async ({
    page,
  }) => {
    await seedSession(page, ADMIN);
    await mockBackend(page, { "GET /auth/me": { status: 200, body: ADMIN } });
    await page.goto("/admin");

    const links = mainNav(page).getByRole("link");
    await expect(links).toHaveCount(3);
    await expect(links).toHaveText(ADMIN_NAV);
    await expect(
      page.locator(
        'a[href="/ai-support"], a[href="/tickets"], a[href="/tickets/new"]',
      ),
    ).toHaveCount(0);
  });

  test("the header shows an employee's name and role", async ({ page }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await page.goto("/tickets");
    await expect(banner(page).getByText("Alex Morgan")).toBeVisible();
    await expect(
      banner(page).getByText("Employee", { exact: true }),
    ).toBeVisible();
  });

  test("the header shows an admin's name and role", async ({ page }) => {
    await seedSession(page, ADMIN);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: ADMIN },
    });
    await page.goto("/admin");
    await expect(banner(page).getByText("Jordan Lee")).toBeVisible();
    await expect(
      banner(page).getByText("Admin", { exact: true }),
    ).toBeVisible();
  });

  test("without a session, employee and admin pages redirect to login", async ({
    page,
  }) => {
    await mockBackend(page);
    for (const path of [
      "/dashboard",
      "/ai-support",
      "/tickets",
      "/admin",
      "/admin/knowledge",
    ]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
    }
  });

  test("an employee opening an admin route is redirected to /ai-support", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await page.goto("/admin/knowledge");

    await expect(page).toHaveURL(/\/ai-support$/);
    await expect(
      page.getByRole("heading", { name: /Knowledge Base/ }),
    ).toHaveCount(0);
  });

  test("an admin opening an employee route is redirected to /admin", async ({
    page,
  }) => {
    await seedSession(page, ADMIN);
    await mockBackend(page, { "GET /auth/me": { status: 200, body: ADMIN } });
    await page.goto("/tickets");

    await expect(page).toHaveURL(/\/admin$/);
  });

  test("an admin opening the chat page is redirected to /admin", async ({
    page,
  }) => {
    await seedSession(page, ADMIN);
    await mockBackend(page, { "GET /auth/me": { status: 200, body: ADMIN } });
    await page.goto("/ai-support");

    await expect(page).toHaveURL(/\/admin$/);
  });

  test("the employee chat page has no header or main nav until the logo is clicked", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await page.goto("/ai-support");

    await expect(
      page.getByRole("heading", { name: "How can I help you today?" }),
    ).toBeVisible();
    await expect(banner(page)).toHaveCount(0);
    await expect(mainNav(page)).toHaveCount(0);

    await page
      .getByRole("button", { name: "Switch between chats and modules" })
      .click();
    await expect(mainNav(page).getByRole("listitem")).toHaveText(EMPLOYEE_NAV);
    await expect(
      mainNav(page).getByRole("link", { name: "Home" }),
    ).toHaveAttribute("href", "/dashboard");
  });

  test("signing out from the chat sidebar profile menu clears the session and goes to login", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
    });
    await page.goto("/ai-support");
    await expect(page.getByText("Alex Morgan").first()).toBeVisible();
    await page.getByRole("button", { name: "Open profile menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await readSession(page)).toBeNull();
  });
  test("an employee sees no admin controls on their ticket list", async ({
    page,
  }) => {
    await seedSession(page, EMPLOYEE);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
      "GET /tickets": { status: 200, body: [TICKET] },
    });
    await page.goto("/tickets");

    await expect(
      page.getByText("VPN keeps disconnecting").first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Assign/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Resolve/ })).toHaveCount(0);
    await expect(
      page.getByRole("columnheader", { name: "Assign to" }),
    ).toHaveCount(0);
  });

  test("an admin sees assign and resolve controls on the ticket list", async ({
    page,
  }) => {
    await seedSession(page, ADMIN);
    await mockBackend(page, {
      "GET /auth/me": { status: 200, body: ADMIN },
      "GET /tickets/all": { status: 200, body: [TICKET] },
    });
    await page.goto("/admin");

    await expect(
      page.getByRole("button", { name: "Assign TICKET-1 to me" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Resolve TICKET-1" }),
    ).toBeVisible();
  });

  test("POST /tickets sends no requester name or email", async ({ page }) => {
    await seedSession(page, EMPLOYEE);
    const calls = await mockBackend(page, {
      "GET /auth/me": { status: 200, body: EMPLOYEE },
      "POST /tickets": {
        status: 201,
        body: { ...TICKET, id: "TICKET-2", subject: "Printer is jammed" },
      },
    });
    await page.goto("/tickets/new");
    await page.getByLabel("Subject").fill("Printer is jammed");
    await page.getByLabel("Category").selectOption("Hardware");
    await page.getByLabel("Description").fill("Paper stuck in tray 2.");
    await page.getByRole("button", { name: "Submit ticket" }).click();

    await expect(page).toHaveURL(/\/tickets$/);
    const [call] = callsTo(calls, "POST", "/tickets");
    expect(call.body).toEqual({
      subject: "Printer is jammed",
      description: "Paper stuck in tray 2.",
      category: "Hardware",
      priority: "Medium",
    });
    expect(Object.keys(call.body as object).join(",")).not.toMatch(
      /requester|email|name/i,
    );
    expect(call.headers["authorization"]).toBe("Bearer token-employee");
  });
});
