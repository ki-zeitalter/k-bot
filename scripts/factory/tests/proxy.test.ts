// The proxy of runs with a Google login (ADR 0007), as a program, through its network interface.
import { expect, test } from "vitest";
import { clientHello, startProxy } from "./support/proxy.ts";

const NPM = "registry.npmjs.org";

test("a TLS connection to an allowed host is passed on unchanged", async () => {
  const proxy = await startProxy([NPM, "api.example.com"]);
  const hello = await clientHello(NPM);

  expect(await proxy.tunnel(`${NPM}:443`, [hello])).toBe("answer");
  expect(proxy.arrived[0]?.includes(hello)).toBe(true);
});

test("a hello that arrives in pieces is passed on, too", async () => {
  const proxy = await startProxy([NPM]);
  const hello = await clientHello(NPM);
  const parts = [
    hello.subarray(0, 3),
    hello.subarray(3, 90),
    hello.subarray(90),
  ];

  expect(await proxy.tunnel(`${NPM}:443`, parts)).toBe("answer");
});

test.each([
  "example.com:443",
  // An allowed name inside another one.
  "registry.npmjs.org.example.com:443",
  "evil-registry.npmjs.org:443",
  // Another port, and an address instead of a name.
  "registry.npmjs.org:80",
  "104.16.0.35:443",
])("a connection to %s is refused", async (target) => {
  const proxy = await startProxy([NPM]);

  expect(await proxy.tunnel(target, [])).toMatch(/^HTTP\/1\.1 403 /);
  expect(proxy.arrived).toEqual([]);
  // The answer can arrive before the line in the log.
  await expect.poll(proxy.output).toContain("Refused: ");
});

test("the name inside the TLS connection has to be the same", async () => {
  // Many services share the addresses of an allowed host. The name in the hello decides which of
  // them answers.
  const proxy = await startProxy([NPM]);

  expect(
    await proxy.tunnel(`${NPM}:443`, [await clientHello("evil.example.com")]),
  ).toBe("");
  expect(await proxy.tunnel(`${NPM}:443`, [await clientHello()])).toBe("");
  expect(proxy.arrived).toEqual([]);
});

/** Turns a harmless extension, the extended master secret, into an encrypted hello. */
async function encryptedHello(name: string): Promise<Buffer> {
  const hello = await clientHello(name);
  const at = hello.indexOf(Buffer.from([0x00, 0x17, 0x00, 0x00]));
  expect(at).toBeGreaterThan(0);
  hello.writeUInt16BE(0xfe0d, at);
  return hello;
}

test("a hello with a second, encrypted name is refused", async () => {
  const proxy = await startProxy([NPM]);

  expect(await proxy.tunnel(`${NPM}:443`, [await encryptedHello(NPM)])).toBe(
    "",
  );
  await expect
    .poll(proxy.output)
    .toContain(`hello for ${NPM} (encrypted hello)`);
  expect(proxy.arrived).toEqual([]);
});

test("with the option for agy it is passed on, but the readable name still counts", async () => {
  const google = "oauth2.googleapis.com";
  const proxy = await startProxy([google], "--allow-encrypted-hello");

  const hello = await encryptedHello(google);
  expect(await proxy.tunnel(`${google}:443`, [hello])).toBe("answer");
  const other = await encryptedHello("evil.example.com");
  expect(await proxy.tunnel(`${google}:443`, [other])).toBe("");
  expect(proxy.arrived).toHaveLength(1);
});

test("anything but TLS is refused", async () => {
  const proxy = await startProxy([NPM]);
  const text = Buffer.from(`GET / HTTP/1.1\r\nHost: ${NPM}\r\n\r\n`);

  expect(await proxy.tunnel(`${NPM}:443`, [text])).toBe("");
  expect(
    await proxy.request(`GET http://${NPM}/ HTTP/1.1\r\nHost: ${NPM}\r\n\r\n`),
  ).toMatch(/^HTTP\/1\.1 403 /);
  expect(proxy.arrived).toEqual([]);
});

test("a broken hello does not end the proxy", async () => {
  const proxy = await startProxy([NPM]);
  const hello = await clientHello(NPM);
  // The record says that it is complete, but the lengths inside lead beyond its end.
  const broken = Buffer.from(hello.subarray(0, 60));
  broken.writeUInt16BE(55, 3);

  expect(await proxy.tunnel(`${NPM}:443`, [broken])).toBe("");
  expect(await proxy.tunnel(`${NPM}:443`, [hello])).toBe("answer");
});
