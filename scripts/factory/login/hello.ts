// Reads the name of the server from the first message of a TLS connection (RFC 8446, 4.1.2). It is
// not encrypted, and decides which service answers when several share an address.

const HANDSHAKE_RECORD = 22;
const CLIENT_HELLO = 1;
const SERVER_NAME = 0;
/** An encrypted hello, with a second name that nobody on the way can read (RFC 9849). */
const ENCRYPTED_CLIENT_HELLO = 0xfe0d;
const HEADER_LENGTH = 5;
/** The longest record that TLS allows. */
const MAX_RECORD_LENGTH = 16 * 1024;

/** Reads numbers and parts one after the other. Throws a `RangeError` at the end of the data. */
function createReader(data: Buffer) {
  let at = 0;
  const reader = {
    take(length: number): Buffer {
      if (at + length > data.length) throw new RangeError("Too short.");
      at += length;
      return data.subarray(at - length, at);
    },
    number: (bytes: number): number => reader.take(bytes).readUIntBE(0, bytes),
    /** A part with its length before it, in as many bytes. */
    part: (bytes: number): Buffer => reader.take(reader.number(bytes)),
    isAtEnd: () => at === data.length,
  };
  return reader;
}

function readServerName(record: Buffer): string | undefined {
  const message = createReader(record);
  if (message.number(1) !== CLIENT_HELLO) return undefined;
  const hello = createReader(message.part(3));
  // The version and the random number.
  hello.take(2 + 32);
  // The session, the ciphers and the compression methods.
  hello.part(1);
  hello.part(2);
  hello.part(1);
  const extensions = createReader(hello.part(2));
  let name: string | undefined;
  while (!extensions.isAtEnd()) {
    const type = extensions.number(2);
    const content = extensions.part(2);
    if (type === ENCRYPTED_CLIENT_HELLO) return undefined;
    if (type !== SERVER_NAME) continue;
    const names = createReader(createReader(content).part(2));
    // The type of the name; there is only one, for host names.
    names.number(1);
    const found = names.part(2).toString("latin1").toLowerCase();
    // Nobody would know which of several names counts.
    if (name !== undefined || !names.isAtEnd()) return undefined;
    name = found;
  }
  return name;
}

/**
 * Returns the name of the server, `"incomplete"` if more data is needed, or `"refused"` if this is no
 * hello with exactly one readable name.
 */
export function readHello(
  data: Buffer,
): { serverName: string } | "incomplete" | "refused" {
  if (data.length > 0 && data[0] !== HANDSHAKE_RECORD) return "refused";
  if (data.length < HEADER_LENGTH) return "incomplete";
  const length = data.readUInt16BE(3);
  if (length > MAX_RECORD_LENGTH) return "refused";
  if (data.length < HEADER_LENGTH + length) return "incomplete";
  try {
    const serverName = readServerName(
      data.subarray(HEADER_LENGTH, HEADER_LENGTH + length),
    );
    return serverName === undefined ? "refused" : { serverName };
  } catch (error) {
    if (error instanceof RangeError) return "refused";
    throw error;
  }
}
