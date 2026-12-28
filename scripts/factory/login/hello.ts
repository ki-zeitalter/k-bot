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

type Hello =
  | {
      serverName: string;
      /** Whether there may be a second name, which nobody on the way can read. */
      encrypted: boolean;
    }
  | { refused: string };

function readRecord(record: Buffer): Hello {
  const message = createReader(record);
  if (message.number(1) !== CLIENT_HELLO) return { refused: "no hello" };
  const hello = createReader(message.part(3));
  // The version and the random number.
  hello.take(2 + 32);
  // The session, the ciphers and the compression methods.
  hello.part(1);
  hello.part(2);
  hello.part(1);
  const extensions = createReader(hello.part(2));
  let name: string | undefined;
  let encrypted = false;
  while (!extensions.isAtEnd()) {
    const type = extensions.number(2);
    const content = extensions.part(2);
    if (type === ENCRYPTED_CLIENT_HELLO) encrypted = true;
    if (type !== SERVER_NAME) continue;
    const names = createReader(createReader(content).part(2));
    // The type of the name; there is only one, for host names.
    names.number(1);
    const found = names.part(2).toString("latin1").toLowerCase();
    // Nobody would know which of several names counts.
    if (name !== undefined || !names.isAtEnd())
      return { refused: "several names" };
    name = found;
  }
  return name === undefined
    ? { refused: "no name" }
    : { serverName: name, encrypted };
}

/**
 * Returns the name of the server, `"incomplete"` if more data is needed, or why this is no hello with
 * exactly one readable name.
 */
export function readHello(data: Buffer): Hello | "incomplete" {
  if (data.length > 0 && data[0] !== HANDSHAKE_RECORD)
    return { refused: "not TLS" };
  if (data.length < HEADER_LENGTH) return "incomplete";
  const length = data.readUInt16BE(3);
  if (length > MAX_RECORD_LENGTH) return { refused: "record too long" };
  if (data.length < HEADER_LENGTH + length) return "incomplete";
  try {
    return readRecord(data.subarray(HEADER_LENGTH, HEADER_LENGTH + length));
  } catch (error) {
    // Also if the hello goes on in another record.
    if (error instanceof RangeError)
      return { refused: `lengths beyond the record of ${length} bytes` };
    throw error;
  }
}
