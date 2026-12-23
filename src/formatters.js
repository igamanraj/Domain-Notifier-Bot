import { escapeHtml } from "./telegram.js";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function registerUrlButtons(domain) {
  const encoded = encodeURIComponent(domain);

  return [
    {
      text: "🌐 Namecheap",
      url: `https://www.namecheap.com/domains/registration/results/?domain=${encoded}`,
    },
    {
      text: "🐷 Porkbun",
      url: `https://porkbun.com/checkout/search?q=${encoded}`,
    },
  ];
}

export function formatShortDate(isoDate) {
  if (!isoDate) {
    return null;
  }

  const parsed = new Date(isoDate);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString().slice(0, 10);
}

export function daysUntil(isoDate, nowMs = Date.now()) {
  if (!isoDate) {
    return null;
  }

  const parsed = new Date(isoDate);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return Math.ceil((parsed.getTime() - nowMs) / MS_PER_DAY);
}

export function formatExpirySummary(isoDate, nowMs = Date.now()) {
  const dateText = formatShortDate(isoDate);

  if (!dateText) {
    return null;
  }

  const remaining = daysUntil(isoDate, nowMs);

  if (remaining === null) {
    return dateText;
  }

  if (remaining < 0) {
    return `${dateText} (expired ${Math.abs(remaining)}d ago)`;
  }

  if (remaining === 0) {
    return `${dateText} (today)`;
  }

  if (remaining <= 30) {
    return `${dateText} (⚠️ in ${remaining}d)`;
  }

  return `${dateText} (${remaining}d left)`;
}

export function formatRelativeTime(isoDate, nowMs = Date.now()) {
  if (!isoDate) {
    return "never";
  }

  const parsed = new Date(isoDate);

  if (Number.isNaN(parsed.getTime())) {
    return "unknown";
  }

  const diffMs = Math.max(0, nowMs - parsed.getTime());
  const minutes = Math.floor(diffMs / 60_000);

  if (minutes < 1) {
    return "just now";
  }

  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.floor(minutes / 60);

  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatRdapStatus(rdapStatus) {
  const list = Array.isArray(rdapStatus)
    ? rdapStatus
    : typeof rdapStatus === "string"
      ? rdapStatus
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      : [];

  if (list.length === 0) {
    return null;
  }

  return list.slice(0, 4).map((item) => escapeHtml(item)).join(", ");
}

export function hasUrgentStatus(rdapStatus) {
  const raw = Array.isArray(rdapStatus)
    ? rdapStatus.join(" ")
    : String(rdapStatus || "");
  const normalized = raw.toLowerCase().replaceAll(" ", "");

  return (
    normalized.includes("pendingdelete") ||
    normalized.includes("redemptionperiod")
  );
}

export function formatDetailsBlock({
  registrar,
  registeredAt,
  expiresAt,
  rdapStatus,
  lastCheckedAt,
  lastError,
}) {
  const lines = [];

  if (registrar) {
    lines.push(`🏢 <b>Registrar:</b> ${escapeHtml(registrar)}`);
  }

  const registeredText = formatShortDate(registeredAt);
  if (registeredText) {
    lines.push(`🗓 <b>Registered:</b> ${registeredText}`);
  }

  const expiryText = formatExpirySummary(expiresAt);
  if (expiryText) {
    lines.push(`⏳ <b>Expires:</b> ${escapeHtml(expiryText)}`);
  }

  const statusText = formatRdapStatus(rdapStatus);
  if (statusText) {
    const icon = hasUrgentStatus(rdapStatus) ? "🔥" : "📌";
    lines.push(`${icon} <b>RDAP Status:</b> ${statusText}`);
  }

  if (lastCheckedAt) {
    lines.push(
      `🕒 <b>Last Checked:</b> ${escapeHtml(formatRelativeTime(lastCheckedAt))}`,
    );
  }

  if (lastError) {
    lines.push(`⚠️ <b>Last Error:</b> ${escapeHtml(lastError)}`);
  }

  return lines.join("\n");
}
