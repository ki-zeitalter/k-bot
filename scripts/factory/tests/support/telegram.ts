// A stand-in for Telegram's Bot API (https://core.telegram.org/bots/api), with one bot.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished } from "vitest";
import { start } from "./mac.ts";

const TELEGRAM = fileURLToPath(new URL("../../telegram.ts", import.meta.url));

export const BOT_TOKEN = "123456789:AAExampleExampleExampleExampleExamp";
export const CHAT = 987654321;

type Chat = { id: number; type: string; first_name?: string; title?: string };
/** It can also break the connection or never say anything. */
type Answer = { status: number; body: object } | "none" | "hangs";

const ok = (result: unknown): Answer => ({
  status: 200,
  body: { ok: true, result },
});

export const refusal = (
  status: number,
  description: string,
  parameters?: object,
): Answer => ({
  status,
  body: {
    ok: false,
    error_code: status,
    description,
    ...(parameters && { parameters }),
  },
});

export type Telegram = Awaited<ReturnType<typeof startTelegram>>;

export async function startTelegram() {
  const state = {
    /** Who has written to the bot. */
    chats: [{ id: CHAT, type: "private", first_name: "Alex" }] as Chat[],
    /** The texts that have arrived. */
    messages: [] as string[],
    /** When it was asked to send something. */
    tries: [] as number[],
    /** Takes the place of the answer to a message. */
    failure: undefined as Answer | undefined,
  };
  const answer = (path: string, body: string): Answer => {
    const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(path) ?? [];
    if (token !== BOT_TOKEN) return refusal(401, "Unauthorized");
    if (method === "getUpdates")
      return ok(
        state.chats.map((chat, index) => ({
          update_id: index + 1,
          message: { message_id: index + 1, date: 0, chat, text: "/start" },
        })),
      );
    if (method !== "sendMessage") return refusal(404, "Not Found");
    state.tries.push(Date.now());
    if (state.failure) return state.failure;
    const { chat_id: chat, text } = JSON.parse(body);
    if (!state.chats.some(({ id }) => id === chat))
      return refusal(400, "Bad Request: chat not found");
    if (!text || text.length > 4096)
      return refusal(400, "Bad Request: message is too long");
    state.messages.push(text);
    return ok({ message_id: state.messages.length, date: 0, text });
  };
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (body += chunk));
    request.on("end", () => {
      const reply = answer(request.url ?? "", body);
      if (reply === "none") {
        request.socket.destroy();
        return;
      }
      if (reply === "hangs") return;
      response.writeHead(reply.status, { "content-type": "application/json" });
      response.end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("No address");
  return Object.assign(state, { url: `http://127.0.0.1:${address.port}` });
}

/** Runs the setup command, with what the code owner types. */
export async function runSetup(
  env: Record<string, string>,
  telegram: Telegram,
  action: string,
  typed = "",
) {
  const command = start(TELEGRAM, [action], {
    ...env,
    FACTORY_TEST_TELEGRAM: telegram.url,
  });
  command.child.stdin.end(typed);
  return { status: await command.ended, output: command.output() };
}

/** Stores the bot as the code owner does, and forgets the test message. */
export async function setUpTelegram(
  env: Record<string, string>,
  telegram: Telegram,
) {
  const setup = await runSetup(env, telegram, "store", `${BOT_TOKEN}\n\n`);
  expect(setup).toMatchObject({ status: 0 });
  telegram.messages.length = 0;
  telegram.tries.length = 0;
}
