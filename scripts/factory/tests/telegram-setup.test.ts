// The command with which the code owner sets up the messages on their phone.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createFactory } from "./support/factory.ts";
import { createMac } from "./support/mac.ts";
import {
  BOT_TOKEN,
  CHAT,
  refusal,
  runSetup,
  startTelegram,
} from "./support/telegram.ts";

async function prepare() {
  const env = await createMac(await createFactory());
  return {
    env,
    telegram: await startTelegram(),
    stored: () =>
      readdirSync(join(env.HOME, "../keychain")).filter(
        (item) => item !== "k-bot-factory-app",
      ),
  };
}

test("the bot is stored after a test message, without showing the token, and can be deleted", async () => {
  const { env, telegram, stored } = await prepare();
  const { status, output } = await runSetup(
    env,
    telegram,
    "store",
    `${BOT_TOKEN}\n\n`,
  );

  expect(status).toBe(0);
  expect(output).toContain(`${CHAT} Alex`);
  expect(output).not.toContain(BOT_TOKEN);
  expect(telegram.messages).toHaveLength(1);
  expect(stored()).toEqual(["k-bot-factory-telegram"]);

  const deletion = await runSetup(env, telegram, "delete");
  expect(deletion.status).toBe(0);
  expect(stored()).toEqual([]);
});

test("if several people have written to the bot, the code owner chooses the chat", async () => {
  const { env, telegram, stored } = await prepare();
  telegram.chats.push(
    { id: 5, type: "private", first_name: "Stranger" },
    { id: -7, type: "group", title: "A group" },
  );
  const unclear = await runSetup(env, telegram, "store", `${BOT_TOKEN}\n\n`);
  expect(unclear.status).toBe(1);
  expect(unclear.output).toContain("5 Stranger");
  expect(unclear.output).not.toContain("A group");
  expect(telegram.messages).toEqual([]);

  const chosen = `${BOT_TOKEN}\n${CHAT}\n`;
  expect((await runSetup(env, telegram, "store", chosen)).status).toBe(0);
  expect(stored()).toEqual(["k-bot-factory-telegram"]);
});

test.each<
  [
    string,
    string,
    (telegram: Awaited<ReturnType<typeof startTelegram>>) => void,
    string,
  ]
>([
  ["the token has the wrong form", "nonsense", () => {}, "no token of a bot"],
  [
    "Telegram does not know the token",
    BOT_TOKEN.replace("AAE", "AAF"),
    () => {},
    "Unauthorized",
  ],
  [
    "nobody has written to the bot",
    BOT_TOKEN,
    (telegram) => (telegram.chats = []),
    "Write a message to your bot",
  ],
  [
    "the test message fails",
    BOT_TOKEN,
    (telegram) =>
      (telegram.failure = refusal(
        403,
        "Forbidden: bot was blocked by the user",
      )),
    "bot was blocked by the user",
  ],
])("nothing is stored if %s", async (_name, token, change, reason) => {
  const { env, telegram, stored } = await prepare();
  change(telegram);
  const { status, output } = await runSetup(
    env,
    telegram,
    "store",
    `${token}\n\n`,
  );

  expect(status).toBe(1);
  expect(output).toContain(reason);
  expect(output).toContain("Nothing was stored.");
  expect(output).not.toContain(token);
  expect(stored()).toEqual([]);
});
