import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";

const telegram = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  editMessageText: vi.fn(),
  answerCallbackQuery: vi.fn(),
  escapeHtml: (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;"),
}));

const checker = vi.hoisted(() => ({
  checkDomain: vi.fn(),
  checkDomainVariants: vi.fn(),
  getVariantDomains: vi.fn((domain) =>
    domain.split(".").length === 2 ? [`${domain.split(".")[0]}.dev`] : [],
  ),
}));

vi.mock("../src/telegram.js", () => telegram);
vi.mock("../src/domainChecker.js", () => checker);

import worker from "../src/index.js";

async function postWebhook(body, customEnv = env, headers = {}) {
  return worker.fetch(
    new Request("http://example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    customEnv,
  );
}

async function sendText(userId, text, username = "tester", customEnv = env) {
  const response = await postWebhook(
    {
      message: {
        from: { id: userId, username },
        text,
      },
    },
    customEnv,
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe("OK");
}

async function sendCallback(
  userId,
  data,
  { messageId = 10, username = "tester", id = "cb-1" } = {},
) {
  const response = await postWebhook({
    callback_query: {
      id,
      from: { id: userId, username },
      data,
      message: {
        message_id: messageId,
        chat: { id: userId },
      },
    },
  });

  expect(response.status).toBe(200);
  expect(await response.text()).toBe("OK");
}

async function seedWatchedDomain(userId, domain, overrides = {}) {
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO watched_domains
      (user_id, username, domain, status, notified, paused, registrar, registered_at, expires_at, rdap_status, last_checked_at, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      String(userId),
      "tester",
      domain,
      overrides.status || "registered",
      overrides.notified ?? 0,
      overrides.paused ?? 0,
      overrides.registrar ?? null,
      overrides.registered_at ?? null,
      overrides.expires_at ?? null,
      overrides.rdap_status ?? null,
      overrides.last_checked_at ?? now,
      overrides.last_error ?? null,
      now,
      now,
    )
    .run();

  return env.DB.prepare(
    "SELECT * FROM watched_domains WHERE user_id = ? AND domain = ?",
  )
    .bind(String(userId), domain)
    .first();
}

beforeEach(async () => {
  telegram.sendMessage.mockReset();
  telegram.editMessageText.mockReset();
  telegram.answerCallbackQuery.mockReset();
  checker.checkDomain.mockReset();
  checker.checkDomainVariants.mockReset();

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS watched_domains (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      username TEXT,
      domain TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'registered',
      notified INTEGER NOT NULL DEFAULT 0,
      paused INTEGER NOT NULL DEFAULT 0,
      registrar TEXT,
      registered_at TEXT,
      expires_at TEXT,
      rdap_status TEXT,
      last_checked_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, domain)
    )`,
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS user_sessions (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      step TEXT NOT NULL,
      domain TEXT,
      status TEXT,
      updated_at TEXT NOT NULL
    )`,
  ).run();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM watched_domains"),
    env.DB.prepare("DELETE FROM user_sessions"),
  ]);
});

describe("commands and inline options", () => {
  it("clears legacy keyboard on /start and sends inline quick options", async () => {
    await sendText(100, "/start");

    expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
    expect(telegram.sendMessage).toHaveBeenNthCalledWith(
      1,
      env,
      100,
      expect.stringContaining("Welcome"),
      expect.objectContaining({
        parse_mode: "HTML",
        reply_markup: { remove_keyboard: true },
      }),
    );
    expect(telegram.sendMessage).toHaveBeenNthCalledWith(
      2,
      env,
      100,
      expect.stringContaining("Quick Options"),
      expect.objectContaining({
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.any(Array),
        }),
      }),
    );
  });

  it("checks a domain sent directly without /start and shows inline actions", async () => {
    checker.checkDomain.mockResolvedValue({
      domain: "example.com",
      available: false,
      status: "registered",
      registrar: "Example Registrar",
      registeredAt: "2020-01-01T00:00:00Z",
      expiresAt: "2028-01-01T00:00:00Z",
      rdapStatus: ["client transfer prohibited"],
    });

    await sendText(100, "https://www.Example.com/about");

    expect(checker.checkDomain).toHaveBeenCalledWith("example.com");
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      env,
      100,
      expect.stringContaining("example.com"),
      expect.objectContaining({
        parse_mode: "HTML",
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            expect.arrayContaining([
              expect.objectContaining({ callback_data: "c:w:example.com" }),
              expect.objectContaining({ callback_data: "c:d:example.com" }),
            ]),
          ]),
        }),
      }),
    );
  });

  it("handles /check command with bot mention and inline Details button", async () => {
    checker.checkDomain.mockResolvedValue({
      domain: "cool.dev",
      available: false,
      status: "registered",
      registrar: "Registrar Inc",
      registeredAt: "2022-05-01T00:00:00Z",
      expiresAt: "2027-05-01T00:00:00Z",
      rdapStatus: ["redemption period"],
    });

    await sendText(100, "/check@MyDomainBot cool.dev");
    expect(telegram.sendMessage).toHaveBeenCalledWith(
      env,
      100,
      expect.stringContaining("redemption/pending delete"),
      expect.any(Object),
    );

    await sendCallback(100, "c:d:cool.dev", { messageId: 55 });

    expect(telegram.answerCallbackQuery).toHaveBeenCalledWith(env, "cb-1", {
      text: "Fetching RDAP details...",
    });
    expect(telegram.editMessageText).toHaveBeenCalledWith(
      env,
      100,
      55,
      expect.stringContaining("Registrar Inc"),
      expect.objectContaining({ parse_mode: "HTML" }),
    );
  });

  it("shows registrar links when a domain is available", async () => {
    checker.checkDomain.mockResolvedValue({
      domain: "freshname.dev",
      available: true,
      status: "available",
      registrar: null,
      registeredAt: null,
      expiresAt: null,
      rdapStatus: [],
    });

    await sendText(100, "/check freshname.dev");

    const [, , text, options] = telegram.sendMessage.mock.calls[0];
    expect(text).toContain("AVAILABLE");
    expect(options.reply_markup.inline_keyboard[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          url: expect.stringContaining("namecheap.com"),
        }),
        expect.objectContaining({
          url: expect.stringContaining("porkbun.com"),
        }),
      ]),
    );
  });

  it("watches a domain via inline Notify Me and enforces per-user watch limit", async () => {
    checker.checkDomain.mockResolvedValue({
      domain: "taken.com",
      available: false,
      status: "registered",
      registrar: "TestReg",
      registeredAt: null,
      expiresAt: "2027-06-01T00:00:00Z",
      rdapStatus: [],
    });

    await sendCallback(100, "c:w:taken.com");

    const saved = await env.DB.prepare(
      "SELECT * FROM watched_domains WHERE user_id = ? AND domain = ?",
    )
      .bind("100", "taken.com")
      .first();

    expect(saved).toMatchObject({
      domain: "taken.com",
      status: "registered",
      registrar: "TestReg",
      paused: 0,
    });

    // Enforce MAX_WATCHED_DOMAINS=1 via /watch
    checker.checkDomain.mockResolvedValue({
      domain: "second.com",
      available: false,
      status: "registered",
      registrar: null,
      registeredAt: null,
      expiresAt: null,
      rdapStatus: [],
    });

    await sendText(100, "/watch second.com", "tester", {
      ...env,
      MAX_WATCHED_DOMAINS: "1",
    });

    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      expect.any(Object),
      100,
      expect.stringContaining("limit of <b>1</b>"),
      expect.any(Object),
    );
  });

  it("handles /list card pause, resume, confirm removal, and user scoping", async () => {
    const userRow = await seedWatchedDomain(100, "example.com");
    await seedWatchedDomain(200, "example.com");

    await sendText(100, "/list");
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      env,
      100,
      expect.stringContaining("Tracked Domains (1)"),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [{ text: "🔒 example.com", callback_data: `w:v:${userRow.id}` }],
          ],
        },
      }),
    );

    // Pause
    await sendCallback(100, `w:p:${userRow.id}`, { messageId: 20 });
    let row = await env.DB.prepare("SELECT paused FROM watched_domains WHERE id = ?")
      .bind(userRow.id)
      .first();
    expect(row.paused).toBe(1);

    // User 200 cannot pause/delete User 100's domain id
    await sendCallback(200, `w:rc:${userRow.id}`, { messageId: 21 });
    row = await env.DB.prepare("SELECT id FROM watched_domains WHERE id = ?")
      .bind(userRow.id)
      .first();
    expect(row).not.toBeNull();

    // Confirm remove prompt
    await sendCallback(100, `w:rm:${userRow.id}`, { messageId: 20 });
    expect(telegram.editMessageText).toHaveBeenLastCalledWith(
      env,
      100,
      20,
      expect.stringContaining("Stop tracking"),
      expect.objectContaining({
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ Yes, Remove", callback_data: `w:rc:${userRow.id}` },
              { text: "Cancel", callback_data: `w:rx:${userRow.id}` },
            ],
          ],
        },
      }),
    );

    // Confirm deletion
    await sendCallback(100, `w:rc:${userRow.id}`, { messageId: 20 });

    const deleted = await env.DB.prepare(
      "SELECT id FROM watched_domains WHERE user_id = ? AND domain = ?",
    )
      .bind("100", "example.com")
      .first();
    const otherUserRow = await env.DB.prepare(
      "SELECT id FROM watched_domains WHERE user_id = ? AND domain = ?",
    )
      .bind("200", "example.com")
      .first();

    expect(deleted).toBeNull();
    expect(otherUserRow).not.toBeNull();
  });

  it("supports /remove command and bulk multi-line domain checks", async () => {
    await seedWatchedDomain(100, "remove-me.com");

    await sendText(100, "/remove remove-me.com");
    const row = await env.DB.prepare(
      "SELECT id FROM watched_domains WHERE user_id = ? AND domain = ?",
    )
      .bind("100", "remove-me.com")
      .first();
    expect(row).toBeNull();

    checker.checkDomain.mockImplementation(async (domain) => ({
      domain,
      available: domain.endsWith(".dev"),
      status: domain.endsWith(".dev") ? "available" : "registered",
    }));

    await sendText(100, "alpha.com\nbeta.dev");

    expect(checker.checkDomain).toHaveBeenCalledTimes(2);
    expect(telegram.sendMessage).toHaveBeenLastCalledWith(
      env,
      100,
      expect.stringContaining("Bulk Check Results"),
      expect.any(Object),
    );
  });

  it("verifies X-Telegram-Bot-Api-Secret-Token when configured", async () => {
    const securedEnv = {
      ...env,
      TELEGRAM_WEBHOOK_SECRET: "super-secret-token",
    };

    const rejected = await postWebhook({ message: { from: { id: 1 }, text: "/help" } }, securedEnv);
    expect(rejected.status).toBe(401);

    const wrongSecret = await postWebhook(
      { message: { from: { id: 1 }, text: "/help" } },
      securedEnv,
      { "X-Telegram-Bot-Api-Secret-Token": "wrong" },
    );
    expect(wrongSecret.status).toBe(401);

    const accepted = await postWebhook(
      { message: { from: { id: 1 }, text: "/help" } },
      securedEnv,
      { "X-Telegram-Bot-Api-Secret-Token": "super-secret-token" },
    );
    expect(accepted.status).toBe(200);
  });

  it("checks variant TLDs via inline button with clear domain labels", async () => {
    checker.checkDomainVariants.mockResolvedValue([
      { domain: "mybrand.dev", status: "available", available: true },
      { domain: "mybrand.io", status: "registered", available: false },
    ]);

    await sendCallback(100, "c:t:mybrand.com", { messageId: 33 });

    const [, , , text, options] = telegram.editMessageText.mock.calls[0];
    expect(text).toContain("mybrand.dev");
    expect(text).toContain("mybrand.io");
    expect(options.reply_markup.inline_keyboard[0][0].text).toContain(
      "mybrand.dev",
    );
  });
});
