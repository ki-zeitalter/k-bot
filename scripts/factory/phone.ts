// The messages to the code owner's phone. They are sent one after the other beside the service's work,
// which never waits for them.
import { setTimeout as sleep } from "node:timers/promises";
import { messageOf } from "./error-message.ts";
import { createMemory } from "./memory.ts";
import { readBot, sendText, TelegramError } from "./telegram.ts";

type Message = {
  text: string;
  failedTries: number;
  /** Not to be sent before this time. */
  notBefore: number;
};

const MAX_TRIES = 5;
/** Messages say in one or two lines what happened. Telegram would accept 4096. */
const MAX_LENGTH = 500;

export type Phone = ReturnType<typeof createPhone>;

/** One line, because some errors have a whole page. */
function shorten(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim();
  // The cut may split a character such as an emoji.
  return line.length > MAX_LENGTH
    ? `${line.slice(0, MAX_LENGTH).toWellFormed()}…`
    : line;
}

/** Also sends what was left when the service last ended. */
export function createPhone(options: {
  log: (text: string) => void;
  /** How long to wait before another try, unless Telegram asks for more. */
  retryMs: number;
}) {
  const memory = createMemory<Message[]>("messages.json", []);
  const messages = memory.read();
  const stopping = new AbortController();
  let sending: Promise<void> | undefined;

  /** Returns whether the message is done with: sent, or not to be tried again. */
  async function trySending(message: Message): Promise<boolean> {
    try {
      // Each time, because the code owner may have changed it.
      const bot = readBot();
      if (bot) await sendText(bot, message.text);
      return true;
    } catch (error) {
      message.failedTries++;
      const asked = error instanceof TelegramError ? error.retryAfterMs : 0;
      message.notBefore = Date.now() + Math.max(options.retryMs, asked);
      if (message.failedTries < MAX_TRIES) return false;
      options.log(
        `A message to the phone was not sent. ${messageOf(error)} It was: ${message.text}`,
      );
      return true;
    }
  }

  async function sendAll(): Promise<void> {
    const { signal } = stopping;
    for (;;) {
      const [message] = messages;
      if (!message) return;
      const waitMs = message.notBefore - Date.now();
      // Stopping ends the wait.
      if (waitMs > 0)
        await sleep(waitMs, undefined, { signal }).catch(() => {});
      if (signal.aborted) return;
      if (await trySending(message)) messages.shift();
      memory.write(messages);
    }
  }

  function start(): void {
    sending ??= sendAll()
      .catch((error) =>
        options.log(`Messages cannot be sent. ${messageOf(error)}`),
      )
      .finally(() => (sending = undefined));
  }

  start();
  return {
    send(text: string, link?: string): void {
      messages.push({
        text: shorten(text) + (link ? `\n${link}` : ""),
        failedTries: 0,
        notBefore: 0,
      });
      memory.write(messages);
      start();
    },
    /** Waits only for a message that is on its way. The others stay for the next start. */
    async stop(): Promise<void> {
      stopping.abort();
      await sending;
    },
  };
}
