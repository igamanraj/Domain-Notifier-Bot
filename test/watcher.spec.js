import { beforeEach, describe, expect, it, vi } from "vitest";

const dependencies = vi.hoisted(() => ({
  checkDomain: vi.fn(),
  getActiveWatchedDomains: vi.fn(),
  prepareUpdateDomainCheck: vi.fn(),
  prepareUpdateDomainError: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock("../src/domainChecker.js", () => ({
  checkDomain: dependencies.checkDomain,
}));

vi.mock("../src/database.js", () => ({
  getActiveWatchedDomains: dependencies.getActiveWatchedDomains,
  prepareUpdateDomainCheck: dependencies.prepareUpdateDomainCheck,
  prepareUpdateDomainError: dependencies.prepareUpdateDomainError,
}));

vi.mock("../src/telegram.js", () => ({
  sendMessage: dependencies.sendMessage,
  escapeHtml: (value) => String(value ?? ""),
}));

import { checkWatchedDomains } from "../src/watcher.js";

function makeEnv() {
  return {
    DB: {
      batch: vi.fn().mockResolvedValue([]),
    },
  };
}

beforeEach(() => {
  dependencies.checkDomain.mockReset();
  dependencies.getActiveWatchedDomains.mockReset();
  dependencies.prepareUpdateDomainCheck.mockReset();
  dependencies.prepareUpdateDomainError.mockReset();
  dependencies.sendMessage.mockReset();

  dependencies.prepareUpdateDomainCheck.mockImplementation((_env, payload) => ({
    type: "check",
    ...payload,
  }));
  dependencies.prepareUpdateDomainError.mockImplementation((_env, payload) => ({
    type: "error",
    ...payload,
  }));
});

describe("checkWatchedDomains", () => {
  it("deduplicates RDAP lookups and notifies all unnotified watchers once in a single batch", async () => {
    const env = makeEnv();
    dependencies.getActiveWatchedDomains.mockResolvedValue([
      { id: 1, user_id: "100", domain: "example.com", status: "registered", notified: 0 },
      { id: 2, user_id: "200", domain: "example.com", status: "registered", notified: 0 },
    ]);
    dependencies.checkDomain.mockResolvedValue({ status: "available" });

    const summary = await checkWatchedDomains(env);

    expect(dependencies.checkDomain).toHaveBeenCalledTimes(1);
    expect(dependencies.sendMessage).toHaveBeenCalledTimes(2);
    expect(dependencies.sendMessage).toHaveBeenCalledWith(
      env,
      "100",
      expect.stringContaining("example.com"),
      expect.objectContaining({
        parse_mode: "HTML",
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            expect.arrayContaining([
              expect.objectContaining({ url: expect.stringContaining("namecheap.com") }),
            ]),
            expect.arrayContaining([
              expect.objectContaining({ callback_data: "w:rm:1" }),
            ]),
          ]),
        }),
      }),
    );
    expect(env.DB.batch).toHaveBeenCalledTimes(1);
    expect(env.DB.batch).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ userId: "100", status: "available", notified: true }),
        expect.objectContaining({ userId: "200", status: "available", notified: true }),
      ]),
    );
    expect(summary).toEqual({ checkedDomains: 1, notified: 2, errors: 0 });
  });

  it("does not notify again while a domain remains available", async () => {
    const env = makeEnv();
    dependencies.getActiveWatchedDomains.mockResolvedValue([
      { id: 1, user_id: "100", domain: "example.com", status: "available", notified: 1 },
    ]);
    dependencies.checkDomain.mockResolvedValue({ status: "available" });

    const summary = await checkWatchedDomains(env);

    expect(dependencies.sendMessage).not.toHaveBeenCalled();
    expect(dependencies.prepareUpdateDomainCheck).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        userId: "100",
        domain: "example.com",
        status: "available",
        notified: true,
      }),
    );
    expect(summary.notified).toBe(0);
  });

  it("resets notification and updates RDAP metadata when registered again", async () => {
    const env = makeEnv();
    dependencies.getActiveWatchedDomains.mockResolvedValue([
      { id: 1, user_id: "100", domain: "example.com", status: "available", notified: 1 },
    ]);
    dependencies.checkDomain.mockResolvedValue({
      status: "registered",
      registrar: "New Registrar",
      registeredAt: "2026-12-01T00:00:00Z",
      expiresAt: "2027-12-01T00:00:00Z",
      rdapStatus: ["active"],
    });

    await checkWatchedDomains(env);

    expect(dependencies.sendMessage).not.toHaveBeenCalled();
    expect(dependencies.prepareUpdateDomainCheck).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        userId: "100",
        domain: "example.com",
        status: "registered",
        notified: false,
        registrar: "New Registrar",
        expiresAt: "2027-12-01T00:00:00Z",
        rdapStatus: ["active"],
      }),
    );
  });

  it("continues notifying other users if one sendMessage fails", async () => {
    const env = makeEnv();
    dependencies.getActiveWatchedDomains.mockResolvedValue([
      { id: 1, user_id: "100", domain: "drop.com", status: "registered", notified: 0 },
      { id: 2, user_id: "200", domain: "drop.com", status: "registered", notified: 0 },
    ]);
    dependencies.checkDomain.mockResolvedValue({ status: "available" });
    dependencies.sendMessage
      .mockRejectedValueOnce(new Error("403 Forbidden: bot blocked"))
      .mockResolvedValueOnce({ ok: true });

    const summary = await checkWatchedDomains(env);

    expect(dependencies.sendMessage).toHaveBeenCalledTimes(2);
    expect(dependencies.prepareUpdateDomainCheck).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        userId: "100",
        notified: false,
        lastError: expect.stringContaining("bot blocked"),
      }),
    );
    expect(dependencies.prepareUpdateDomainCheck).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        userId: "200",
        notified: true,
        lastError: null,
      }),
    );
    expect(summary).toEqual({ checkedDomains: 1, notified: 1, errors: 1 });
  });

  it("records check errors without overwriting previous status", async () => {
    const env = makeEnv();
    dependencies.getActiveWatchedDomains.mockResolvedValue([
      { id: 1, user_id: "100", domain: "broken.xyz", status: "registered", notified: 0 },
    ]);
    dependencies.checkDomain.mockResolvedValue({
      status: "error",
      error: "RDAP timeout",
    });

    const summary = await checkWatchedDomains(env);

    expect(dependencies.sendMessage).not.toHaveBeenCalled();
    expect(dependencies.prepareUpdateDomainError).toHaveBeenCalledWith(
      env,
      expect.objectContaining({
        userId: "100",
        domain: "broken.xyz",
        lastError: "RDAP timeout",
      }),
    );
    expect(env.DB.batch).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({ checkedDomains: 1, notified: 0, errors: 1 });
  });
});
