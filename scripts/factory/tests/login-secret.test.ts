// The search for a Google login in what a run would publish.
import { afterEach, expect, test, vi } from "vitest";
import { containsModelKey, hideModelKey, searchModelKey } from "../secrets.ts";

const ACCESS = `ya29.a0${"Ab-_9".repeat(20)}`;
const REFRESH = `1//0${"cD3-_".repeat(18)}`;

const useLogin = () => vi.stubEnv("FACTORY_AGENT", "gemini-login");
afterEach(() => vi.unstubAllEnvs());

test.each([
  ["an access token", `{"access_token":"${ACCESS}"}`],
  ["a refresh token", `refresh ${REFRESH}\n`],
  ["UTF-16", Buffer.from(REFRESH, "utf16le")],
])("the login is found: %s", (_, data) => {
  useLogin();

  expect(containsModelKey(data)).toBe(true);
});

test("a login that arrives in two parts is found", () => {
  useLogin();
  const search = searchModelKey();
  const data = Buffer.from(`text ${REFRESH} text`);
  search.add(data.subarray(0, 12));
  search.add(data.subarray(12));

  expect(search.found()).toBe(true);
});

test.each([
  "ya29. and 1// are how the tokens start",
  "see https://example.com/1//0",
  // A checksum, as in package-lock.json.
  `sha512-abc1//0${"cD3e".repeat(18)}==`,
])("other text is no login: %s", (text) => {
  useLogin();

  expect(containsModelKey(text)).toBe(false);
});

test("the login is removed from the log", () => {
  useLogin();

  expect(hideModelKey(`a ${ACCESS} b ${REFRESH} c`)).toBe(
    "a [login removed] b [login removed] c",
  );
});
