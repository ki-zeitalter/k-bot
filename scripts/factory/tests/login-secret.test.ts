// The search for a Google login in what a run would publish.
import { afterEach, expect, test, vi } from "vitest";
import {
  findCredentials,
  hideCredentials,
  searchCredentials,
} from "../secrets.ts";

const ACCESS = `ya29.a0${"Ab-_9".repeat(20)}`;
const REFRESH = `1//0${"cD3-_".repeat(18)}`;

const useLogin = () => vi.stubEnv("FACTORY_AGENT", "gemini-login");
afterEach(() => vi.unstubAllEnvs());

test.each([
  ["an access token", `{"access_token":"${ACCESS}"}`],
  ["a refresh token", `refresh ${REFRESH}\n`],
  ["a variable", `REFRESH_TOKEN=${REFRESH}`],
  ["an address", `https://example.com/?access_token=${ACCESS}`],
  ["a path", `/tokens/${REFRESH}`],
  ["a line of text in JSON", JSON.stringify(`token:\n${REFRESH}`)],
  ["slashes escaped in JSON", REFRESH.replaceAll("/", String.raw`\/`)],
  ["slashes escaped in an address", encodeURIComponent(REFRESH)],
  ["UTF-16", Buffer.from(REFRESH, "utf16le")],
])("the login is found: %s", (_, data) => {
  useLogin();

  expect(findCredentials(data)).toEqual(["Google login"]);
});

test("a login that arrives in two parts is found", () => {
  useLogin();
  const search = searchCredentials();
  const data = Buffer.from(`text ${REFRESH} text`);
  search.add(data.subarray(0, 12));
  search.add(data.subarray(12));

  expect(search.found()).toEqual(["Google login"]);
});

test.each([
  "ya29. and 1// are how the tokens start",
  "see https://example.com/1//0",
  // A checksum, as in package-lock.json.
  `sha512-abc1//0${"cD3e".repeat(18)}==`,
  // Other data in Base64.
  `data:image/png;base64,${"iVBORw0KGgo".repeat(6)}1//0${"cD3e".repeat(18)}==`,
])("other text is no login: %s", (text) => {
  useLogin();

  expect(findCredentials(text)).toEqual([]);
});

test("a checksum that arrives in parts is no login, wherever they are cut", () => {
  useLogin();
  const checksum = `sha512-${"aB3d".repeat(9)}1//0${"cD3e".repeat(12)}==`;
  const data = Buffer.from(`${"-".repeat(300)}${checksum}${" ".repeat(300)}`);
  for (let cut = 0; cut < data.length; cut++) {
    const search = searchCredentials();
    search.add(data.subarray(0, cut));
    search.add(data.subarray(cut));
    expect(search.found()).toEqual([]);
  }
});

test("a login is found wherever its parts are cut", () => {
  useLogin();
  const data = Buffer.from(
    `${"-".repeat(300)} ${REFRESH} ${" ".repeat(300)}`,
    "utf16le",
  );
  for (let cut = 0; cut < data.length; cut++) {
    const search = searchCredentials();
    search.add(data.subarray(0, cut));
    search.add(data.subarray(cut));
    expect(search.found()).toEqual(["Google login"]);
  }
});

test("the login is removed from the log", () => {
  useLogin();

  expect(hideCredentials(`a ${ACCESS} b ${REFRESH} c`)).toBe(
    "a [login removed] b [login removed] c",
  );
});
