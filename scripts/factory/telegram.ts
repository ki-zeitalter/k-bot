// The code owner's own Telegram bot, which sends messages to their phone. Its token and the chat are in
// the keychain of their Mac, outside the repo and the containers.
//
//   node scripts/factory/telegram.ts store    asks for both, sends a test message and replaces what is stored
//   node scripts/factory/telegram.ts delete   deletes both here; the token stays valid at Telegram
import { stripVTControlCharacters } from "node:util";
import { ask } from "./ask.ts";
import { messageOf } from "./error-message.ts";
import { asObject, asText, isObject, type JsonObject } from "./json-files.ts";
import {
  deleteFromKeychain,
  NotInKeychain,
  readFromKeychain,
  storeInKeychain,
} from "./keychain.ts";

const KEYCHAIN_ITEM = "k-bot-factory-telegram";

/** Only tests use another one. */
const API = process.env["FACTORY_TEST_TELEGRAM"] ?? "https://api.telegram.org";

const TOKEN = /^\d+:[\w-]{30,}$/;
const TIME_LIMIT_MS = 10_000;

/** The bot, and the chat in which it writes to the code owner. */
export type Bot = { token: string; chat: number };

/** Why Telegram did not do something. */
export class TelegramError extends Error {
  /** How long Telegram wants to be left alone. */
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs = 0) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

/** The address has the token, so nothing of an error that could repeat it may get out. */
async function post(
  token: string,
  method: string,
  content: JsonObject,
): Promise<JsonObject> {
  try {
    const response = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(content),
      signal: AbortSignal.timeout(TIME_LIMIT_MS),
    });
    return asObject(await response.json());
  } catch {
    throw new TelegramError("Telegram could not be reached.");
  }
}

/** Calls a method of https://core.telegram.org/bots/api and returns its result. */
async function call(
  token: string,
  method: string,
  content: JsonObject = {},
): Promise<unknown> {
  const answer = await post(token, method, content);
  if (answer["ok"] === true) return answer["result"];
  const { description, parameters } = answer;
  const seconds = isObject(parameters) ? Number(parameters["retry_after"]) : 0;
  throw new TelegramError(
    `Telegram refused: ${String(description)}`,
    (seconds || 0) * 1000,
  );
}

/** Nothing if the code owner has not set up a bot. Throws if the keychain cannot be read. */
export function readBot(): Bot | undefined {
  try {
    const { token, chat } = readFromKeychain(KEYCHAIN_ITEM);
    return { token: asText(token), chat: Number(chat) };
  } catch (error) {
    if (error instanceof NotInKeychain) return undefined;
    throw new Error("The bot could not be read from the keychain.", {
      cause: error,
    });
  }
}

/** Sends plain text. Throws a `TelegramError` if it may not have arrived. */
export async function sendText(
  { token, chat }: Bot,
  text: string,
): Promise<void> {
  await call(token, "sendMessage", {
    chat_id: chat,
    text,
    link_preview_options: { is_disabled: true },
  });
}

/** Who has written to the bot in private lately, by the ID of the chat. Anybody can. */
async function findChats(token: string): Promise<Map<number, string>> {
  const updates = await call(token, "getUpdates");
  const chats = new Map<number, string>();
  for (const update of Array.isArray(updates) ? updates : []) {
    const chat = update?.message?.chat;
    if (chat?.type === "private")
      chats.set(chat.id, stripVTControlCharacters(String(chat.first_name)));
  }
  return chats;
}

async function chooseChat(token: string): Promise<number> {
  const chats = await findChats(token);
  const [first] = chats.keys();
  if (first === undefined)
    throw new Error(
      "Nobody has written to the bot lately. Write a message to your bot in Telegram, then try again.",
    );
  console.log("These people have written to the bot:");
  for (const [id, name] of chats) console.log(`${id} ${name}`);
  const isOnly = chats.size === 1;
  const answer = ask(
    `The number of your chat${isOnly ? " (Enter if it is this one)" : ""}: `,
  );
  const chat = answer === "" && isOnly ? first : Number(answer);
  if (!chats.has(chat)) throw new Error("This is none of the chats.");
  return chat;
}

async function store(): Promise<void> {
  const token = ask("The bot's token from @BotFather: ", true);
  try {
    if (!TOKEN.test(token)) throw new Error("This is no token of a bot.");
    const bot = { token, chat: await chooseChat(token) };
    await sendText(bot, "The k-bot factory can send you messages.");
    storeInKeychain(KEYCHAIN_ITEM, bot);
  } catch (error) {
    throw new Error(`${messageOf(error)} Nothing was stored.`, {
      cause: error,
    });
  }
  console.log(
    "You should have a test message now. The token and the chat are in the keychain.",
  );
}

function remove(): void {
  deleteFromKeychain(KEYCHAIN_ITEM);
  console.log(
    "The token and the chat are deleted here. The token stays valid until you revoke it with @BotFather.",
  );
}

if (import.meta.main) {
  const ACTIONS: Record<string, () => Promise<void> | void> = {
    store,
    delete: remove,
  };
  const action = ACTIONS[process.argv[2] ?? ""];
  try {
    if (!action || process.argv.length !== 3)
      throw new Error("Usage: telegram.ts store|delete");
    await action();
  } catch (error) {
    console.error(messageOf(error));
    process.exitCode = 1;
  }
}
