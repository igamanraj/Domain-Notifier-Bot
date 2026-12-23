const TELEGRAM_API = (token) => `https://api.telegram.org/bot${token}`;

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function callTelegram(env, method, payload) {
  const response = await fetch(
    `${TELEGRAM_API(env.TELEGRAM_BOT_TOKEN)}/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );

  if (!response.ok) {
    const errorText = await response.text();

    throw new Error(
      `Telegram API ${method} error ${response.status}: ${errorText}`,
    );
  }

  return response.json();
}

export async function sendMessage(env, chatId, text, options = {}) {
  return callTelegram(env, "sendMessage", {
    chat_id: chatId,
    text,
    ...options,
  });
}

export async function editMessageText(
  env,
  chatId,
  messageId,
  text,
  options = {},
) {
  try {
    return await callTelegram(env, "editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...options,
    });
  } catch (error) {
    if (error.message.includes("message is not modified")) {
      return null;
    }

    throw error;
  }
}

export async function answerCallbackQuery(
  env,
  callbackQueryId,
  options = {},
) {
  return callTelegram(env, "answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    ...options,
  });
}

export async function setMyCommands(env, commands) {
  return callTelegram(env, "setMyCommands", {
    commands,
  });
}
