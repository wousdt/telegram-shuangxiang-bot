# Telegram 双向转发机器人（Cloudflare Workers）

用户私聊机器人后，消息会被复制到管理员私聊或管理群。管理员直接“回复”该条用户消息，机器人就会把回复复制回原用户。文字、图片、视频、文件、语音、贴纸等 Telegram 支持 `copyMessage` 的消息类型均可转发。

## 准备

1. 在 Telegram 找 `@BotFather`，执行 `/newbot` 创建机器人并取得 Bot Token。
2. 取得管理员私聊 ID 或管理群 ID（群 ID 通常是负数，例如 `-100...`）。把机器人加入管理群，并允许它读取和发送消息。
3. 安装 Node.js 20+，然后在本目录执行：

```bash
npm install
npx wrangler login
```

## 部署

`wrangler.jsonc` 使用 Cloudflare 的自动资源配置。先做一次初始部署，让 Cloudflare 创建 Worker 和 KV：

```bash
npm run deploy
```

然后写入三个加密 Secret，并再次部署正式版本：

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put ADMIN_CHAT_ID
npx wrangler secret put WEBHOOK_SECRET
npm run deploy
```

`WEBHOOK_SECRET` 请使用只包含 `A-Z a-z 0-9 _ -` 的随机字符串。记下部署输出中的地址，例如：

```text
https://telegram-bidirectional-relay.<你的子域>.workers.dev
```

注册 webhook（替换三个尖括号内容）：

```bash
curl -fsS "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "content-type: application/json" \
  -d '{"url":"https://telegram-bidirectional-relay.<你的子域>.workers.dev/webhook","secret_token":"<WEBHOOK_SECRET>","allowed_updates":["message","edited_message"]}'
```

成功时会返回 `{"ok":true,...}`。随后让普通账号私聊机器人发消息，管理员在管理聊天中回复机器人复制出的那条消息即可。

## 本地开发

创建 `.dev.vars`（不要提交）：

```dotenv
BOT_TOKEN="123456:example"
ADMIN_CHAT_ID="123456789"
WEBHOOK_SECRET="replace_me"
```

运行 `npm run dev`。Telegram 的线上 webhook 无法直接访问 localhost，可使用临时隧道，或部署后测试。

## 安全与行为

- Worker 会校验 Telegram webhook 的秘密请求头，伪造请求会得到 401。
- Token、管理员 ID 和 webhook secret 全部使用 Cloudflare Secrets，不写进源码。
- 消息映射在 KV 中保留 30 天；超过期限后无法通过旧消息继续回复。
- 机器人只接收私聊用户消息；管理员身份由 `ADMIN_CHAT_ID` 对应的私聊或群聊决定。
