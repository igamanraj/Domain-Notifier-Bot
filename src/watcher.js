import { checkDomain } from "./domainChecker.js";
import {
  getActiveWatchedDomains,
  prepareUpdateDomainCheck,
  prepareUpdateDomainError,
} from "./database.js";
import { escapeHtml, sendMessage } from "./telegram.js";
import { registerUrlButtons } from "./formatters.js";

function availableAlertMarkup(watched) {
  const rows = [registerUrlButtons(watched.domain)];

  if (watched.id !== undefined && watched.id !== null) {
    rows.push([
      {
        text: "🗑️ Stop Tracking",
        callback_data: `w:rm:${watched.id}`,
      },
    ]);
  }

  return { inline_keyboard: rows };
}

export async function checkWatchedDomains(env) {
  console.log("🔎 Checking watched domains...");

  const domains = await getActiveWatchedDomains(env);

  if (domains.length === 0) {
    console.log("📭 No active watched domains.");
    return { checkedDomains: 0, notified: 0, errors: 0 };
  }

  // Group watchers by domain so each unique domain is queried once per run
  const watchersByDomain = new Map();

  for (const watched of domains) {
    if (!watchersByDomain.has(watched.domain)) {
      watchersByDomain.set(watched.domain, []);
    }

    watchersByDomain.get(watched.domain).push(watched);
  }

  const statements = [];
  let notifiedCount = 0;
  let errorCount = 0;

  for (const [domain, watchers] of watchersByDomain.entries()) {
    console.log(`🌐 Checking ${domain} (${watchers.length} watcher(s))`);

    const result = await checkDomain(domain);
    const checkedAt = new Date().toISOString();

    console.log(`${domain}: ${result.status}`);

    if (result.status !== "available" && result.status !== "registered") {
      errorCount += 1;
      console.error(
        `⚠️ Could not determine status for ${domain}: ${result.error}`,
      );

      for (const watched of watchers) {
        statements.push(
          prepareUpdateDomainError(env, {
            userId: watched.user_id,
            domain: watched.domain,
            lastCheckedAt: checkedAt,
            lastError: result.error || `Unexpected status: ${result.status}`,
          }),
        );
      }

      continue;
    }

    if (result.status === "available") {
      for (const watched of watchers) {
        const wasNotified = Number(watched.notified) === 1;

        if (!wasNotified) {
          try {
            await sendMessage(
              env,
              watched.user_id,
              `🎉 <b>GOOD NEWS!</b>\n\n🌐 <code>${escapeHtml(watched.domain)}</code>\n\n✅ This domain appears to be <b>AVAILABLE</b> now!\nRegister it before someone else does.`,
              {
                parse_mode: "HTML",
                reply_markup: availableAlertMarkup(watched),
              },
            );

            notifiedCount += 1;
            statements.push(
              prepareUpdateDomainCheck(env, {
                userId: watched.user_id,
                domain: watched.domain,
                status: "available",
                notified: true,
                registrar: null,
                registeredAt: null,
                expiresAt: null,
                rdapStatus: null,
                lastCheckedAt: checkedAt,
                lastError: null,
              }),
            );
          } catch (error) {
            errorCount += 1;
            console.error(
              `⚠️ Failed to notify user ${watched.user_id} for ${watched.domain}: ${error.message}`,
            );

            // Keep notified = 0 so a future run retries notification
            statements.push(
              prepareUpdateDomainCheck(env, {
                userId: watched.user_id,
                domain: watched.domain,
                status: "available",
                notified: false,
                registrar: null,
                registeredAt: null,
                expiresAt: null,
                rdapStatus: null,
                lastCheckedAt: checkedAt,
                lastError: `Notify failed: ${error.message}`,
              }),
            );
          }

          continue;
        }

        // Already notified: refresh last_checked_at and clear prior errors
        statements.push(
          prepareUpdateDomainCheck(env, {
            userId: watched.user_id,
            domain: watched.domain,
            status: "available",
            notified: true,
            registrar: null,
            registeredAt: null,
            expiresAt: null,
            rdapStatus: null,
            lastCheckedAt: checkedAt,
            lastError: null,
          }),
        );
      }

      continue;
    }

    // Domain is registered: store latest metadata and reset notified flag
    for (const watched of watchers) {
      statements.push(
        prepareUpdateDomainCheck(env, {
          userId: watched.user_id,
          domain: watched.domain,
          status: "registered",
          notified: false,
          registrar: result.registrar || null,
          registeredAt: result.registeredAt || null,
          expiresAt: result.expiresAt || null,
          rdapStatus: result.rdapStatus || null,
          lastCheckedAt: checkedAt,
          lastError: null,
        }),
      );
    }
  }

  if (statements.length > 0) {
    await env.DB.batch(statements);
  }

  console.log(
    `✅ Domain check completed (${watchersByDomain.size} unique domain(s), ${notifiedCount} alert(s), ${errorCount} error(s)).`,
  );

  return {
    checkedDomains: watchersByDomain.size,
    notified: notifiedCount,
    errors: errorCount,
  };
}
