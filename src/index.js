import {
  getSession,
  saveSession,
  addWatchedDomain,
  getWatchedDomainsByUser,
  getWatchedDomainById,
  getWatchedDomainByName,
  countWatchedDomainsByUser,
  setWatchedDomainPaused,
  deleteWatchedDomain,
  deleteWatchedDomainById,
  updateDomainStatus,
  getBotStats,
} from "./database.js";
import {
  checkDomain,
  checkDomainVariants,
  getVariantDomains,
} from "./domainChecker.js";
import {
  answerCallbackQuery,
  editMessageText,
  escapeHtml,
  sendMessage,
} from "./telegram.js";
import {
  daysUntil,
  formatDetailsBlock,
  formatExpirySummary,
  formatRelativeTime,
  hasUrgentStatus,
  registerUrlButtons,
} from "./formatters.js";
import { checkWatchedDomains } from "./watcher.js";

const DOMAIN_REGEX =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DEFAULT_MAX_WATCHED_DOMAINS = 20;
const MAX_BULK_CHECK = 5;
const textEncoder = new TextEncoder();

export const BOT_COMMANDS = [
  { command: "start", description: "Open menu & welcome guide" },
  { command: "check", description: "Check if a domain is available" },
  { command: "watch", description: "Track a domain for availability" },
  { command: "list", description: "View & manage tracked domains" },
  { command: "remove", description: "Stop tracking a domain" },
  { command: "pause", description: "Pause alerts for a domain" },
  { command: "resume", description: "Resume alerts for a domain" },
  { command: "stats", description: "View monitoring stats" },
  { command: "help", description: "Show commands & tips" },
];

function getMaxWatchedDomains(env) {
  const parsed = Number.parseInt(env.MAX_WATCHED_DOMAINS, 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_WATCHED_DOMAINS;
}

function normalizeDomain(input) {
  return String(input || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:].*$/, "")
    .replace(/\.$/, "");
}

function isValidDomain(domain) {
  return domain.length <= 253 && DOMAIN_REGEX.test(domain);
}

function parseCommand(text) {
  const match = text.match(
    /^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]+))?$/,
  );

  if (!match) {
    return null;
  }

  return {
    command: match[1].toLowerCase(),
    args: (match[2] || "").trim(),
  };
}

function domainCallback(prefix, domain, fallback) {
  const candidate = `${prefix}${domain}`;
  return textEncoder.encode(candidate).length <= 64 ? candidate : fallback;
}

async function verifyWebhookSecret(request, env) {
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    return true;
  }

  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token");

  if (!provided) {
    return false;
  }

  const a = textEncoder.encode(provided);
  const b = textEncoder.encode(env.TELEGRAM_WEBHOOK_SECRET);

  if (a.byteLength !== b.byteLength) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }

  return diff === 0;
}

function mainMenuMarkup() {
  return {
    inline_keyboard: [
      [
        { text: "🔎 Check Domain", callback_data: "m:check" },
        { text: "🔔 Watch Domain", callback_data: "m:watch" },
      ],
      [
        { text: "📋 My Domains", callback_data: "m:list" },
        { text: "❓ Help", callback_data: "m:help" },
      ],
    ],
  };
}

function checkedDomainMarkup(domain, result, isWatching = false) {
  const rows = [];
  const hasVariants = getVariantDomains(domain).length > 0;

  if (result.available) {
    rows.push(registerUrlButtons(domain));

    const actions = [
      {
        text: "🔄 Re-check",
        callback_data: domainCallback("c:r:", domain, "s:r"),
      },
    ];

    if (hasVariants) {
      actions.push({
        text: "🔍 Other TLDs",
        callback_data: domainCallback("c:t:", domain, "s:t"),
      });
    }

    rows.push(actions);
  } else {
    const primaryRow = [];

    if (!isWatching) {
      primaryRow.push({
        text: "🔔 Notify Me",
        callback_data: domainCallback("c:w:", domain, "s:w"),
      });
    }

    primaryRow.push({
      text: "📊 Details",
      callback_data: domainCallback("c:d:", domain, "s:d"),
    });

    rows.push(primaryRow);

    const secondaryRow = [
      {
        text: "🔄 Re-check",
        callback_data: domainCallback("c:r:", domain, "s:r"),
      },
    ];

    if (hasVariants) {
      secondaryRow.push({
        text: "🔍 Other TLDs",
        callback_data: domainCallback("c:t:", domain, "s:t"),
      });
    }

    rows.push(secondaryRow);
  }

  rows.push([{ text: "📋 My Domains", callback_data: "m:list" }]);

  return { inline_keyboard: rows };
}

function formatCheckResultText(domain, result, { isWatching = false } = {}) {
  const escapedDomain = escapeHtml(domain);

  if (result.status === "error" || result.status === "unknown") {
    return `⚠️ <b>Couldn't check</b> <code>${escapedDomain}</code>\n\n${escapeHtml(result.error || "Please try again later.")}`;
  }

  if (result.available) {
    return `🎉 <b>AVAILABLE!</b>\n\n🌐 <code>${escapedDomain}</code>\n\nThis domain appears free to register.`;
  }

  const lines = [
    `❌ <b>Registered (Unavailable)</b>`,
    ``,
    `🌐 <code>${escapedDomain}</code>`,
  ];

  const expiryText = formatExpirySummary(result.expiresAt);
  if (expiryText) {
    lines.push(`⏳ Expires: ${escapeHtml(expiryText)}`);
  }

  if (hasUrgentStatus(result.rdapStatus)) {
    lines.push(`🔥 <b>Notice:</b> Domain is in redemption/pending delete!`);
  }

  if (isWatching) {
    lines.push(`\n🔔 You're already tracking this domain.`);
  }

  return lines.join("\n");
}

function formatDetailedDomainText(domain, result, isWatching = false) {
  const escapedDomain = escapeHtml(domain);
  const statusLine = result.available
    ? "✅ <b>Available</b>"
    : "❌ <b>Registered</b>";

  const details = formatDetailsBlock({
    registrar: result.registrar,
    registeredAt: result.registeredAt,
    expiresAt: result.expiresAt,
    rdapStatus: result.rdapStatus,
    lastCheckedAt: new Date().toISOString(),
  });

  const body = details || "No extra RDAP details were returned by the registry.";
  const watchNote = isWatching ? "\n\n🔔 Currently in your watchlist." : "";

  return `📊 <b>Domain Details</b>\n\n🌐 <code>${escapedDomain}</code>\n${statusLine}\n\n${body}${watchNote}`;
}

function buildListView(domains) {
  if (domains.length === 0) {
    return {
      text: `📭 <b>Your watchlist is empty.</b>\n\nType any domain name or use <code>/watch example.com</code> to start tracking.`,
      reply_markup: mainMenuMarkup(),
    };
  }

  const lines = [`📋 <b>Tracked Domains (${domains.length})</b>\n`];
  const buttons = [];

  for (let i = 0; i < domains.length; i += 1) {
    const item = domains[i];
    const isPaused = Number(item.paused) === 1;
    let icon = "🔒";

    if (isPaused) {
      icon = "⏸️";
    } else if (item.status === "available") {
      icon = "🎉";
    } else if (hasUrgentStatus(item.rdap_status)) {
      icon = "🔥";
    } else if (item.last_error) {
      icon = "⚠️";
    }

    const metaParts = [];

    if (isPaused) {
      metaParts.push("paused");
    } else if (item.status === "available") {
      metaParts.push("available");
    } else {
      const rem = daysUntil(item.expires_at);
      if (rem !== null && rem <= 30) {
        metaParts.push(rem < 0 ? "expired" : `exp ${rem}d`);
      }
    }

    if (item.last_checked_at) {
      metaParts.push(formatRelativeTime(item.last_checked_at));
    }

    const suffix =
      metaParts.length > 0 ? ` — <i>${escapeHtml(metaParts.join(" · "))}</i>` : "";

    lines.push(`${i + 1}. ${icon} <code>${escapeHtml(item.domain)}</code>${suffix}`);
    buttons.push([
      {
        text: `${icon} ${item.domain}`,
        callback_data: `w:v:${item.id}`,
      },
    ]);
  }

  lines.push(`\nTap a domain below to view details or manage it.`);

  return {
    text: lines.join("\n"),
    reply_markup: { inline_keyboard: buttons },
  };
}

function buildWatchedCardView(watched) {
  const isPaused = Number(watched.paused) === 1;
  const statusLabel = isPaused
    ? "⏸️ <b>Paused</b>"
    : watched.status === "available"
      ? "🎉 <b>Available</b>"
      : "🔒 <b>Registered (Watching)</b>";

  const details = formatDetailsBlock({
    registrar: watched.registrar,
    registeredAt: watched.registered_at,
    expiresAt: watched.expires_at,
    rdapStatus: watched.rdap_status,
    lastCheckedAt: watched.last_checked_at,
    lastError: watched.last_error,
  });

  const rows = [];

  if (watched.status === "available") {
    rows.push(registerUrlButtons(watched.domain));
  }

  rows.push([
    { text: "🔄 Re-check", callback_data: `w:c:${watched.id}` },
    {
      text: isPaused ? "▶️ Resume" : "⏸️ Pause",
      callback_data: `w:p:${watched.id}`,
    },
  ]);

  rows.push([
    { text: "🗑️ Remove", callback_data: `w:rm:${watched.id}` },
    { text: "⬅️ Back to List", callback_data: "m:list" },
  ]);

  return {
    text: `🌐 <code>${escapeHtml(watched.domain)}</code>\n${statusLabel}${details ? `\n\n${details}` : ""}`,
    reply_markup: { inline_keyboard: rows },
  };
}

function helpText() {
  return [
    `❓ <b>Domain Notifier Help</b>`,
    ``,
    `Just send any domain name (like <code>example.com</code>) anytime to check it, or send up to ${MAX_BULK_CHECK} domains (one per line) for a bulk check.`,
    ``,
    `<b>Commands</b>`,
    `/start — Open the main menu`,
    `/check &lt;domain&gt; — Check availability &amp; details`,
    `/watch &lt;domain&gt; — Start tracking a domain`,
    `/list — View &amp; manage tracked domains`,
    `/remove &lt;domain&gt; — Stop tracking a domain`,
    `/pause &lt;domain&gt; — Mute alerts temporarily`,
    `/resume &lt;domain&gt; — Re-enable alerts`,
    `/stats — View monitoring stats`,
    `/help — Show this guide`,
    ``,
    `⏰ Active domains are checked automatically every 12 hours (00:00 &amp; 12:00 UTC).`,
  ].join("\n");
}

async function deliverMessageOrEdit(env, chatId, messageId, text, options = {}) {
  const payload = {
    parse_mode: "HTML",
    ...options,
  };

  if (messageId) {
    return editMessageText(env, chatId, messageId, text, payload);
  }

  return sendMessage(env, chatId, text, payload);
}

async function tryAddWatch(env, userId, username, domain, result) {
  const existing = await getWatchedDomainByName(env, userId, domain);
  const maxAllowed = getMaxWatchedDomains(env);

  if (!existing) {
    const currentCount = await countWatchedDomainsByUser(env, userId);

    if (currentCount >= maxAllowed) {
      return {
        ok: false,
        reason: "limit",
        maxAllowed,
      };
    }
  }

  await addWatchedDomain(env, {
    userId,
    username,
    domain,
    status: result?.status === "available" ? "available" : "registered",
    registrar: result?.registrar || null,
    registeredAt: result?.registeredAt || null,
    expiresAt: result?.expiresAt || null,
    rdapStatus: result?.rdapStatus || null,
    lastCheckedAt: new Date().toISOString(),
  });

  return { ok: true, alreadyExisted: Boolean(existing) };
}

async function performSingleCheck(
  env,
  userId,
  username,
  domain,
  { messageId = null, autoWatch = false } = {},
) {
  const result = await checkDomain(domain);

  if (result.status === "error" || result.status === "unknown") {
    await deliverMessageOrEdit(
      env,
      userId,
      messageId,
      formatCheckResultText(domain, result),
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "🔄 Retry",
                callback_data: domainCallback("c:r:", domain, "s:r"),
              },
            ],
            [{ text: "📋 My Domains", callback_data: "m:list" }],
          ],
        },
      },
    );

    return;
  }

  let existing = await getWatchedDomainByName(env, userId, domain);

  await saveSession(env, {
    userId,
    username,
    step: autoWatch && !result.available ? "watching" : "domain_checked",
    domain,
    status: result.status,
  });

  if (autoWatch && !result.available) {
    const watchOutcome = await tryAddWatch(env, userId, username, domain, result);

    if (!watchOutcome.ok && watchOutcome.reason === "limit") {
      await deliverMessageOrEdit(
        env,
        userId,
        messageId,
        `⚠️ You've reached the limit of <b>${watchOutcome.maxAllowed}</b> watched domains.\n\nRemove one from your list first, then try again.`,
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: "📋 Manage Watchlist", callback_data: "m:list" }],
            ],
          },
        },
      );
      return;
    }

    existing = await getWatchedDomainByName(env, userId, domain);

    const expiryLine = formatExpirySummary(result.expiresAt);
    await deliverMessageOrEdit(
      env,
      userId,
      messageId,
      `🔔 <b>Now tracking</b> <code>${escapeHtml(domain)}</code>${expiryLine ? `\n⏳ Expires: ${escapeHtml(expiryLine)}` : ""}\n\nI'll alert you as soon as it becomes available (checked every 12h).`,
      {
        reply_markup: checkedDomainMarkup(domain, result, true),
      },
    );
    return;
  }

  if (existing) {
    await updateDomainStatus(
      env,
      userId,
      domain,
      result.status,
      result.status === "available",
      {
        registrar: result.status === "registered" ? result.registrar || null : null,
        registeredAt:
          result.status === "registered" ? result.registeredAt || null : null,
        expiresAt: result.status === "registered" ? result.expiresAt || null : null,
        rdapStatus:
          result.status === "registered" ? result.rdapStatus || null : null,
        lastCheckedAt: new Date().toISOString(),
        lastError: null,
      },
    );
  }

  await deliverMessageOrEdit(
    env,
    userId,
    messageId,
    formatCheckResultText(domain, result, { isWatching: Boolean(existing) }),
    {
      reply_markup: checkedDomainMarkup(domain, result, Boolean(existing)),
    },
  );
}

async function performBulkCheck(env, userId, rawDomains) {
  const uniqueDomains = [];
  const invalidEntries = [];

  for (const raw of rawDomains) {
    const normalized = normalizeDomain(raw);
    if (!normalized) {
      continue;
    }

    if (!isValidDomain(normalized)) {
      invalidEntries.push(raw.trim());
      continue;
    }

    if (!uniqueDomains.includes(normalized)) {
      uniqueDomains.push(normalized);
    }
  }

  const truncated = uniqueDomains.length > MAX_BULK_CHECK;
  const targets = uniqueDomains.slice(0, MAX_BULK_CHECK);

  if (targets.length === 0) {
    await sendMessage(
      env,
      userId,
      `❌ No valid domains found.\n\nExample:\n<code>example.com</code>\n<code>example.dev</code>`,
      { parse_mode: "HTML" },
    );
    return;
  }

  const results = await Promise.all(targets.map((domain) => checkDomain(domain)));
  const lines = [`🔎 <b>Bulk Check Results</b>\n`];
  const watchButtons = [];

  for (const result of results) {
    if (result.status === "available") {
      lines.push(`🎉 <code>${escapeHtml(result.domain)}</code> — <b>Available</b>`);
    } else if (result.status === "registered") {
      const exp = formatExpirySummary(result.expiresAt);
      lines.push(
        `❌ <code>${escapeHtml(result.domain)}</code> — Registered${exp ? ` (${escapeHtml(exp)})` : ""}`,
      );
      watchButtons.push([
        {
          text: `🔔 Watch ${result.domain}`,
          callback_data: domainCallback("c:w:", result.domain, "s:w"),
        },
      ]);
    } else {
      lines.push(`⚠️ <code>${escapeHtml(result.domain)}</code> — Could not check`);
    }
  }

  if (invalidEntries.length > 0) {
    lines.push(
      `\n⚠️ Skipped invalid: ${invalidEntries
        .slice(0, 3)
        .map((item) => `<code>${escapeHtml(item)}</code>`)
        .join(", ")}`,
    );
  }

  if (truncated) {
    lines.push(`\nℹ️ Checked the first ${MAX_BULK_CHECK} domains.`);
  }

  await sendMessage(env, userId, lines.join("\n"), {
    parse_mode: "HTML",
    reply_markup: {
      inline_keyboard: [
        ...watchButtons.slice(0, 5),
        [{ text: "📋 My Domains", callback_data: "m:list" }],
      ],
    },
  });
}

async function handleStart(env, message) {
  const userId = message.from.id;

  await saveSession(env, {
    userId,
    username: message.from.username || null,
    step: "idle",
  });

  // Dismiss any legacy reply keyboard from v1
  await sendMessage(
    env,
    userId,
    `👋 <b>Welcome to Domain Notifier!</b>\n\nSend any domain name (like <code>example.com</code>) anytime to check its availability, or pick an option below.`,
    {
      parse_mode: "HTML",
      reply_markup: {
        remove_keyboard: true,
      },
    },
  );

  await sendMessage(env, userId, `✨ <b>Quick Options</b>`, {
    parse_mode: "HTML",
    reply_markup: mainMenuMarkup(),
  });
}

async function showList(env, userId, messageId = null) {
  const domains = await getWatchedDomainsByUser(env, userId);
  const view = buildListView(domains);
  await deliverMessageOrEdit(env, userId, messageId, view.text, {
    reply_markup: view.reply_markup,
  });
}

async function handleRemoveCommand(env, message, args) {
  const userId = message.from.id;
  const username = message.from.username || null;

  if (!args) {
    await saveSession(env, { userId, username, step: "idle" });
    await showList(env, userId);
    return;
  }

  const domain = normalizeDomain(args);

  if (!isValidDomain(domain)) {
    await sendMessage(
      env,
      userId,
      `❌ Invalid domain.\n\nUsage: <code>/remove example.com</code>`,
      { parse_mode: "HTML" },
    );
    return;
  }

  const wasDeleted = await deleteWatchedDomain(env, userId, domain);

  await saveSession(env, { userId, username, step: "idle" });

  await sendMessage(
    env,
    userId,
    wasDeleted
      ? `✅ Stopped monitoring <code>${escapeHtml(domain)}</code>.`
      : `❌ <code>${escapeHtml(domain)}</code> is not in your watchlist.`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[{ text: "📋 My Domains", callback_data: "m:list" }]],
      },
    },
  );
}

async function handlePauseToggleCommand(env, message, args, paused) {
  const userId = message.from.id;
  const action = paused ? "pause" : "resume";

  if (!args) {
    await sendMessage(
      env,
      userId,
      `Usage: <code>/${action} example.com</code>\nOr tap a domain inside /list.`,
      { parse_mode: "HTML" },
    );
    return;
  }

  const domain = normalizeDomain(args);

  if (!isValidDomain(domain)) {
    await sendMessage(
      env,
      userId,
      `❌ Invalid domain.\n\nUsage: <code>/${action} example.com</code>`,
      { parse_mode: "HTML" },
    );
    return;
  }

  const watched = await getWatchedDomainByName(env, userId, domain);

  if (!watched) {
    await sendMessage(
      env,
      userId,
      `❌ <code>${escapeHtml(domain)}</code> is not in your watchlist.`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{ text: "📋 My Domains", callback_data: "m:list" }]],
        },
      },
    );
    return;
  }

  await setWatchedDomainPaused(env, userId, watched.id, paused);

  await sendMessage(
    env,
    userId,
    paused
      ? `⏸️ Paused alerts for <code>${escapeHtml(domain)}</code>.`
      : `▶️ Resumed alerts for <code>${escapeHtml(domain)}</code>.`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: `🌐 Manage ${domain}`, callback_data: `w:v:${watched.id}` }],
          [{ text: "📋 My Domains", callback_data: "m:list" }],
        ],
      },
    },
  );
}

async function handleStatsCommand(env, userId) {
  const stats = await getBotStats(env);
  const myCount = await countWatchedDomainsByUser(env, userId);
  const maxAllowed = getMaxWatchedDomains(env);

  await sendMessage(
    env,
    userId,
    [
      `📈 <b>Bot Stats</b>`,
      ``,
      `👤 <b>Your Watchlist:</b> ${myCount} / ${maxAllowed}`,
      `🌐 <b>Total Entries:</b> ${stats.totalWatched} (${stats.activeWatched} active, ${stats.pausedWatched} paused)`,
      `🔎 <b>Unique Domains:</b> ${stats.uniqueDomains}`,
      `👥 <b>Users:</b> ${stats.uniqueUsers}`,
      `🎉 <b>Currently Available:</b> ${stats.availableCount}`,
      `⏰ <b>Schedule:</b> Every 12 hours (00:00 &amp; 12:00 UTC)`,
    ].join("\n"),
    {
      parse_mode: "HTML",
      reply_markup: mainMenuMarkup(),
    },
  );
}

async function handleTextMessage(env, message) {
  const userId = message.from.id;
  const username = message.from.username || null;
  const text = message.text.trim();
  const parsed = parseCommand(text);

  if (parsed) {
    const { command, args } = parsed;

    if (command === "start") {
      await handleStart(env, message);
      return;
    }

    if (command === "help") {
      await sendMessage(env, userId, helpText(), {
        parse_mode: "HTML",
        reply_markup: mainMenuMarkup(),
      });
      return;
    }

    if (command === "list") {
      await saveSession(env, { userId, username, step: "idle" });
      await showList(env, userId);
      return;
    }

    if (command === "stats") {
      await handleStatsCommand(env, userId);
      return;
    }

    if (command === "remove" || command === "delete") {
      await handleRemoveCommand(env, message, args);
      return;
    }

    if (command === "pause") {
      await handlePauseToggleCommand(env, message, args, true);
      return;
    }

    if (command === "resume") {
      await handlePauseToggleCommand(env, message, args, false);
      return;
    }

    if (command === "check") {
      if (!args) {
        await saveSession(env, {
          userId,
          username,
          step: "waiting_for_domain",
        });
        await sendMessage(
          env,
          userId,
          `🔎 Send the domain you want to check (e.g. <code>example.com</code>):`,
          { parse_mode: "HTML" },
        );
        return;
      }

      const domain = normalizeDomain(args);

      if (!isValidDomain(domain)) {
        await sendMessage(
          env,
          userId,
          `❌ Invalid domain.\n\nUsage: <code>/check example.com</code>`,
          { parse_mode: "HTML" },
        );
        return;
      }

      await performSingleCheck(env, userId, username, domain);
      return;
    }

    if (command === "watch") {
      if (!args) {
        await saveSession(env, {
          userId,
          username,
          step: "waiting_for_watch_domain",
        });
        await sendMessage(
          env,
          userId,
          `🔔 Send the domain you want to track (e.g. <code>example.com</code>):`,
          { parse_mode: "HTML" },
        );
        return;
      }

      const domain = normalizeDomain(args);

      if (!isValidDomain(domain)) {
        await sendMessage(
          env,
          userId,
          `❌ Invalid domain.\n\nUsage: <code>/watch example.com</code>`,
          { parse_mode: "HTML" },
        );
        return;
      }

      await performSingleCheck(env, userId, username, domain, {
        autoWatch: true,
      });
      return;
    }

    await sendMessage(
      env,
      userId,
      `❓ Unknown command. Use /help to see all options.`,
      { reply_markup: mainMenuMarkup() },
    );
    return;
  }

  const session = await getSession(env, userId);

  // Legacy deletion prompt compatibility
  if (session?.step === "waiting_for_domain_deletion") {
    const domain = normalizeDomain(text);

    if (!isValidDomain(domain)) {
      await sendMessage(
        env,
        userId,
        `❌ Invalid domain.\n\nPlease enter a domain from your tracked list, or use /list to tap and remove.`,
        { parse_mode: "HTML" },
      );
      return;
    }

    const wasDeleted = await deleteWatchedDomain(env, userId, domain);
    await saveSession(env, { userId, username, step: "idle" });

    await sendMessage(
      env,
      userId,
      wasDeleted
        ? `✅ Stopped monitoring <code>${escapeHtml(domain)}</code>.`
        : `❌ <code>${escapeHtml(domain)}</code> is not being tracked by you.`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [[{ text: "📋 My Domains", callback_data: "m:list" }]],
        },
      },
    );
    return;
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length > 1) {
    await saveSession(env, { userId, username, step: "idle" });
    await performBulkCheck(env, userId, lines);
    return;
  }

  const domain = normalizeDomain(text);

  if (!isValidDomain(domain)) {
    await sendMessage(
      env,
      userId,
      `Please enter a valid domain name (like <code>example.com</code>), or pick an option below.`,
      {
        parse_mode: "HTML",
        reply_markup: mainMenuMarkup(),
      },
    );
    return;
  }

  const autoWatch = session?.step === "waiting_for_watch_domain";
  await performSingleCheck(env, userId, username, domain, { autoWatch });
}

async function resolveDomainFromCallback(env, userId, data, prefix) {
  if (data.startsWith(prefix)) {
    const domain = normalizeDomain(data.slice(prefix.length));
    return isValidDomain(domain) ? domain : null;
  }

  const session = await getSession(env, userId);
  return session?.domain || null;
}

async function handleCallbackQuery(env, callbackQuery) {
  const userId = callbackQuery.from?.id;
  const username = callbackQuery.from?.username || null;
  const data = callbackQuery.data || "";
  const message = callbackQuery.message;
  const chatId = message?.chat?.id ?? userId;
  const messageId = message?.message_id ?? null;

  if (!userId) {
    return;
  }

  if (data === "m:menu") {
    await answerCallbackQuery(env, callbackQuery.id);
    await deliverMessageOrEdit(env, chatId, messageId, `✨ <b>Quick Options</b>`, {
      reply_markup: mainMenuMarkup(),
    });
    return;
  }

  if (data === "m:list") {
    await answerCallbackQuery(env, callbackQuery.id);
    await showList(env, chatId, messageId);
    return;
  }

  if (data === "m:help") {
    await answerCallbackQuery(env, callbackQuery.id);
    await deliverMessageOrEdit(env, chatId, messageId, helpText(), {
      reply_markup: {
        inline_keyboard: [[{ text: "⬅️ Back to Menu", callback_data: "m:menu" }]],
      },
    });
    return;
  }

  if (data === "m:check") {
    await saveSession(env, { userId, username, step: "waiting_for_domain" });
    await answerCallbackQuery(env, callbackQuery.id);
    await sendMessage(
      env,
      chatId,
      `🔎 Send the domain you want to check (e.g. <code>example.com</code>):`,
      { parse_mode: "HTML" },
    );
    return;
  }

  if (data === "m:watch") {
    await saveSession(env, {
      userId,
      username,
      step: "waiting_for_watch_domain",
    });
    await answerCallbackQuery(env, callbackQuery.id);
    await sendMessage(
      env,
      chatId,
      `🔔 Send the domain you want to track (e.g. <code>example.com</code>):`,
      { parse_mode: "HTML" },
    );
    return;
  }

  // Checked-domain actions: watch / re-check / details / variant TLDs
  if (data.startsWith("c:w:") || data === "s:w") {
    const domain = await resolveDomainFromCallback(env, userId, data, "c:w:");

    if (!domain) {
      await answerCallbackQuery(env, callbackQuery.id, {
        text: "Domain expired from session. Check it again.",
        show_alert: true,
      });
      return;
    }

    const result = await checkDomain(domain);

    if (result.available) {
      await answerCallbackQuery(env, callbackQuery.id, {
        text: "Good news — it's already available!",
      });
      await deliverMessageOrEdit(
        env,
        chatId,
        messageId,
        formatCheckResultText(domain, result),
        { reply_markup: checkedDomainMarkup(domain, result, false) },
      );
      return;
    }

    const watchOutcome = await tryAddWatch(
      env,
      userId,
      username,
      domain,
      result.status === "registered" ? result : null,
    );

    if (!watchOutcome.ok && watchOutcome.reason === "limit") {
      await answerCallbackQuery(env, callbackQuery.id, {
        text: `Watchlist limit reached (${watchOutcome.maxAllowed} domains).`,
        show_alert: true,
      });
      return;
    }

    await answerCallbackQuery(env, callbackQuery.id, {
      text: `Tracking ${domain}!`,
    });

    await deliverMessageOrEdit(
      env,
      chatId,
      messageId,
      `🔔 <b>Notification enabled!</b>\n\n🌐 <code>${escapeHtml(domain)}</code>\n\nI'll check it every 12 hours and notify you as soon as it becomes available.`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "📋 My Domains", callback_data: "m:list" }],
          ],
        },
      },
    );
    return;
  }

  if (data.startsWith("c:r:") || data === "s:r") {
    const domain = await resolveDomainFromCallback(env, userId, data, "c:r:");

    if (!domain) {
      await answerCallbackQuery(env, callbackQuery.id, {
        text: "Domain expired from session.",
        show_alert: true,
      });
      return;
    }

    await answerCallbackQuery(env, callbackQuery.id, {
      text: `Checking ${domain}...`,
    });
    await performSingleCheck(env, chatId, username, domain, { messageId });
    return;
  }

  if (data.startsWith("c:d:") || data === "s:d") {
    const domain = await resolveDomainFromCallback(env, userId, data, "c:d:");

    if (!domain) {
      await answerCallbackQuery(env, callbackQuery.id, {
        text: "Domain expired from session.",
        show_alert: true,
      });
      return;
    }

    await answerCallbackQuery(env, callbackQuery.id, {
      text: "Fetching RDAP details...",
    });

    const result = await checkDomain(domain);
    const existing = await getWatchedDomainByName(env, userId, domain);

    if (result.status === "error" || result.status === "unknown") {
      await deliverMessageOrEdit(
        env,
        chatId,
        messageId,
        formatCheckResultText(domain, result),
        {
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "🔄 Retry",
                  callback_data: domainCallback("c:d:", domain, "s:d"),
                },
              ],
              [{ text: "📋 My Domains", callback_data: "m:list" }],
            ],
          },
        },
      );
      return;
    }

    await deliverMessageOrEdit(
      env,
      chatId,
      messageId,
      formatDetailedDomainText(domain, result, Boolean(existing)),
      { reply_markup: checkedDomainMarkup(domain, result, Boolean(existing)) },
    );
    return;
  }

  if (data.startsWith("c:t:") || data === "s:t") {
    const domain = await resolveDomainFromCallback(env, userId, data, "c:t:");

    if (!domain) {
      await answerCallbackQuery(env, callbackQuery.id, {
        text: "Domain expired from session.",
        show_alert: true,
      });
      return;
    }

    await answerCallbackQuery(env, callbackQuery.id, {
      text: "Checking other extensions...",
    });

    const variants = await checkDomainVariants(domain);

    if (variants.length === 0) {
      await sendMessage(
        env,
        chatId,
        `ℹ️ Extension comparison is only available for root domains like <code>example.com</code>.`,
        { parse_mode: "HTML" },
      );
      return;
    }

    const lines = [
      `🔍 <b>Other Extensions for</b> <code>${escapeHtml(domain)}</code>\n`,
    ];
    const buttons = [];

    for (const variant of variants) {
      if (variant.status === "available") {
        lines.push(`🎉 <code>${escapeHtml(variant.domain)}</code> — <b>Available</b>`);
        const encoded = encodeURIComponent(variant.domain);
        buttons.push([
          {
            text: `🌐 ${variant.domain} · Namecheap`,
            url: `https://www.namecheap.com/domains/registration/results/?domain=${encoded}`,
          },
          {
            text: `🐷 Porkbun`,
            url: `https://porkbun.com/checkout/search?q=${encoded}`,
          },
        ]);
      } else if (variant.status === "registered") {
        lines.push(`❌ <code>${escapeHtml(variant.domain)}</code> — Registered`);
      } else {
        lines.push(`⚠️ <code>${escapeHtml(variant.domain)}</code> — Unknown`);
      }
    }

    buttons.push([
      {
        text: `⬅️ Back to ${domain}`,
        callback_data: domainCallback("c:r:", domain, "s:r"),
      },
      { text: "📋 My Domains", callback_data: "m:list" },
    ]);

    await deliverMessageOrEdit(env, chatId, messageId, lines.join("\n"), {
      reply_markup: { inline_keyboard: buttons },
    });
    return;
  }

  // Watched-domain card actions (all scoped by userId + integer row id)
  const watchedMatch = data.match(/^w:(v|c|p|rm|rc|rx):(\d+)$/);

  if (!watchedMatch) {
    await answerCallbackQuery(env, callbackQuery.id);
    return;
  }

  const action = watchedMatch[1];
  const watchedId = Number(watchedMatch[2]);
  const watched = await getWatchedDomainById(env, userId, watchedId);

  if (!watched) {
    await answerCallbackQuery(env, callbackQuery.id, {
      text: "This domain is no longer in your list.",
      show_alert: true,
    });
    await showList(env, chatId, messageId);
    return;
  }

  if (action === "v" || action === "rx") {
    await answerCallbackQuery(env, callbackQuery.id);
    const view = buildWatchedCardView(watched);
    await deliverMessageOrEdit(env, chatId, messageId, view.text, {
      reply_markup: view.reply_markup,
    });
    return;
  }

  if (action === "p") {
    const nextPaused = Number(watched.paused) !== 1;
    await setWatchedDomainPaused(env, userId, watchedId, nextPaused);
    const updated = await getWatchedDomainById(env, userId, watchedId);

    await answerCallbackQuery(env, callbackQuery.id, {
      text: nextPaused ? "Alerts paused." : "Alerts resumed.",
    });

    const view = buildWatchedCardView(updated);
    await deliverMessageOrEdit(env, chatId, messageId, view.text, {
      reply_markup: view.reply_markup,
    });
    return;
  }

  if (action === "c") {
    await answerCallbackQuery(env, callbackQuery.id, {
      text: `Re-checking ${watched.domain}...`,
    });

    const result = await checkDomain(watched.domain);
    const checkedAt = new Date().toISOString();

    if (result.status === "available") {
      await updateDomainStatus(env, userId, watched.domain, "available", true, {
        registrar: null,
        registeredAt: null,
        expiresAt: null,
        rdapStatus: null,
        lastCheckedAt: checkedAt,
        lastError: null,
      });
    } else if (result.status === "registered") {
      await updateDomainStatus(env, userId, watched.domain, "registered", false, {
        registrar: result.registrar || null,
        registeredAt: result.registeredAt || null,
        expiresAt: result.expiresAt || null,
        rdapStatus: result.rdapStatus || null,
        lastCheckedAt: checkedAt,
        lastError: null,
      });
    } else {
      await updateDomainStatus(
        env,
        userId,
        watched.domain,
        watched.status,
        Number(watched.notified) === 1,
        {
          registrar: watched.registrar,
          registeredAt: watched.registered_at,
          expiresAt: watched.expires_at,
          rdapStatus: watched.rdap_status,
          lastCheckedAt: checkedAt,
          lastError: result.error || `Unexpected status: ${result.status}`,
        },
      );
    }

    const updated = await getWatchedDomainById(env, userId, watchedId);
    const view = buildWatchedCardView(updated);
    await deliverMessageOrEdit(env, chatId, messageId, view.text, {
      reply_markup: view.reply_markup,
    });
    return;
  }

  if (action === "rm") {
    await answerCallbackQuery(env, callbackQuery.id);
    await deliverMessageOrEdit(
      env,
      chatId,
      messageId,
      `🗑️ Stop tracking <code>${escapeHtml(watched.domain)}</code>?`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: "✅ Yes, Remove", callback_data: `w:rc:${watchedId}` },
              { text: "Cancel", callback_data: `w:rx:${watchedId}` },
            ],
          ],
        },
      },
    );
    return;
  }

  if (action === "rc") {
    await deleteWatchedDomainById(env, userId, watchedId);
    await answerCallbackQuery(env, callbackQuery.id, {
      text: `Removed ${watched.domain}.`,
    });
    await showList(env, chatId, messageId);
  }
}

async function handleTelegramUpdate(env, update) {
  if (update.callback_query) {
    await handleCallbackQuery(env, update.callback_query);
    return;
  }

  const message = update.message;

  if (!message || !message.text || !message.from?.id) {
    return;
  }

  await handleTextMessage(env, message);
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") {
      return new Response("Domain Notifier Worker is running!", {
        status: 200,
      });
    }

    const isAuthorized = await verifyWebhookSecret(request, env);

    if (!isAuthorized) {
      return new Response("Unauthorized", { status: 401 });
    }

    try {
      const update = await request.json();
      await handleTelegramUpdate(env, update);
      return new Response("OK");
    } catch (error) {
      console.error("❌ Telegram webhook error:", error);
      return new Response("Internal Server Error", { status: 500 });
    }
  },

  async scheduled(controller, env) {
    console.log("⏰ Cron triggered!");
    console.log(
      "🕐 Scheduled time:",
      new Date(controller.scheduledTime).toISOString(),
    );
    console.log("📅 Cron:", controller.cron);

    await checkWatchedDomains(env);
  },
};
