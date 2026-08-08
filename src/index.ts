interface Env {
  BOT_TOKEN: string;
  ADMIN_CHAT_ID: string;
  WEBHOOK_SECRET: string;
  RELAY_KV: KVNamespace;
}

interface TelegramUser { id: number; first_name: string; last_name?: string; username?: string }
interface TelegramMessage {
  message_id: number;
  chat: { id: number; type: string };
  from?: TelegramUser;
  text?: string;
  reply_to_message?: TelegramMessage;
}
interface TelegramUpdate { update_id: number; message?: TelegramMessage; edited_message?: TelegramMessage }
interface TelegramResult<T> { ok: boolean; result?: T; description?: string }

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8" },
});

async function telegram<T>(env: Env, method: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as TelegramResult<T>;
  if (!response.ok || !data.ok || data.result === undefined) {
    throw new Error(`Telegram ${method} failed: ${data.description ?? response.status}`);
  }
  return data.result;
}

async function sendText(env: Env, chatId: string | number, text: string): Promise<void> {
  await telegram(env, "sendMessage", { chat_id: chatId, text });
}

async function handleUserMessage(env: Env, message: TelegramMessage): Promise<void> {
  const user = message.from;
  if (!user) return;
  if (message.text === "/start") {
    await sendText(env, message.chat.id, "你好！请直接发送消息，管理员会在这里回复你。");
    return;
  }
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ");
  const username = user.username ? `@${user.username}` : "无用户名";
  const header = await telegram<TelegramMessage>(env, "sendMessage", {
    chat_id: env.ADMIN_CHAT_ID,
    text: `📨 来自 ${name} (${username})\n用户 ID: ${user.id}`,
  });
  const copied = await telegram<{ message_id: number }>(env, "copyMessage", {
    chat_id: env.ADMIN_CHAT_ID,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
    reply_parameters: { message_id: header.message_id },
  });
  await env.RELAY_KV.put(`admin-message:${copied.message_id}`, String(message.chat.id), {
    expirationTtl: 60 * 60 * 24 * 30,
  });
}

async function handleAdminMessage(env: Env, message: TelegramMessage): Promise<void> {
  const repliedId = message.reply_to_message?.message_id;
  if (!repliedId) {
    if (message.text?.startsWith("/")) {
      await sendText(env, env.ADMIN_CHAT_ID, "请直接回复某条用户消息，机器人会把回复发给用户");
    }
    return;
  }
  const userChatId = await env.RELAY_KV.get(`admin-message:${repliedId}`);
  if (!userChatId) {
    await sendText(env, env.ADMIN_CHAT_ID, "找不到对应用户。请回复机器人复制过来的用户消息（映射保留 30 天）。");
    return;
  }
  await telegram(env, "copyMessage", {
    chat_id: userChatId,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
  });
  await env.RELAY_KV.put(`admin-message:${message.message_id}`, userChatId, {
    expirationTtl: 60 * 60 * 24 * 30,
  });
}

async function handleUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const message = update.message ?? update.edited_message;
  if (!message) return;
  if (String(message.chat.id) === env.ADMIN_CHAT_ID) await handleAdminMessage(env, message);
  else if (message.chat.type === "private") await handleUserMessage(env, message);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return json({ ok: true, service: "telegram-bidirectional-relay" });
    }
    if (request.method !== "POST" || url.pathname !== "/webhook") {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }
    let update: TelegramUpdate;
    try { update = await request.json<TelegramUpdate>(); }
    catch { return new Response("Bad request", { status: 400 }); }
    ctx.waitUntil(handleUpdate(env, update).catch((error) => console.error(error)));
    return json({ ok: true });
  },
} satisfies ExportedHandler<Env>;
