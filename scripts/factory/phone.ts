// The messages to the code owner's phone. They are sent one after the other beside the service's work,
// which never waits for them.
import { setTimeout as sleep } from "node:timers/promises";
import { messageOf } from "./error-message.ts";
import { createMemory } from "./memory.ts";
import { MAX_TEXT, readBot, sendText, TelegramError } from "./telegram.ts";

type Message = { text: string; failedTries: number };

const MAX_TRIES = 5;

export type Phone = ReturnType<typeof createPhone>;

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

  /** Returns how long to wait before the next try. */
  async function trySending(message: Message): Promise<number> {
    const giveUp = (reason: string) => {
      options.log(
        `A message to the phone was not sent. ${reason} It was: ${message.text}`,
      );
      messages.shift();
      return 0;
    };
    // Each time, because the code owner may have changed it.
    const bot = readBot();
    if (!bot) return giveUp("There is no bot in the keychain.");
    try {
      await sendText(bot, message.text);
      messages.shift();
      return 0;
    } catch (error) {
      message.failedTries++;
      if (message.failedTries >= MAX_TRIES) return giveUp(messageOf(error));
      const asked = error instanceof TelegramError ? error.retryAfterMs : 0;
      return Math.max(options.retryMs, asked);
    }
  }

  async function sendAll(): Promise<void> {
    const { signal } = stopping;
    for (;;) {
      const [message] = messages;
      if (!message || signal.aborted) return;
      const waitMs = await trySending(message);
      memory.write(messages);
      // Stopping ends the wait.
      if (waitMs > 0)
        await sleep(waitMs, undefined, { signal }).catch(() => {});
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
      const end = link ? `\n${link}` : "";
      messages.push({
        text: `${text.slice(0, MAX_TEXT - end.length)}${end}`,
        failedTries: 0,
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
