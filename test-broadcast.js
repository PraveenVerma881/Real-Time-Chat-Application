const net = require("net");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const DB_FILE = process.env.CHAT_DB_FILE || path.join(__dirname, "data", "messages.json");

function connectUser(username) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ port: 3000, host: "127.0.0.1" });
    const key = crypto.randomBytes(16).toString("base64");
    const messages = [];

    socket.once("connect", () => {
      socket.write([
        "GET /ws HTTP/1.1",
        "Host: localhost:3000",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
        "",
        "",
      ].join("\r\n"));
    });

    socket.once("data", () => {
      send(socket, { type: "login", username });
      resolve({ username, socket, messages });
    });

    socket.on("data", (buffer) => {
      for (const payload of decodeAll(buffer)) {
        try {
          messages.push(JSON.parse(payload));
        } catch {
          reject(new Error(`Invalid JSON received by ${username}`));
        }
      }
    });

    socket.on("error", reject);
  });
}

function encryptedMessageFixture() {
  return {
    clientSentAt: new Date().toISOString(),
    ciphertext: crypto.randomBytes(32).toString("base64"),
    iv: crypto.randomBytes(12).toString("base64"),
    salt: crypto.randomBytes(16).toString("base64"),
    hmac: crypto.randomBytes(32).toString("base64"),
    signature: crypto.randomBytes(64).toString("base64"),
    publicKey: JSON.stringify({ kty: "EC", crv: "P-256", x: "test", y: "test", ext: true }),
  };
}

function send(socket, payload) {
  const data = Buffer.from(JSON.stringify(payload));
  const mask = crypto.randomBytes(4);
  const header = data.length < 126
    ? Buffer.from([0x81, 0x80 | data.length])
    : Buffer.from([0x81, 0xfe, data.length >> 8, data.length & 0xff]);
  const masked = Buffer.from(data.map((byte, index) => byte ^ mask[index % 4]));
  socket.write(Buffer.concat([header, mask, masked]));
}

function decodeAll(buffer) {
  const messages = [];
  let offset = 0;

  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f;
    if (opcode === 0x8) break;

    let length = buffer[offset + 1] & 0x7f;
    offset += 2;

    if (length === 126) {
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      length = Number(buffer.readBigUInt64BE(offset));
      offset += 8;
    }

    messages.push(buffer.slice(offset, offset + length).toString("utf8"));
    offset += length;
  }

  return messages;
}

async function run() {
  const a = await connectUser("Test User A");
  const b = await connectUser("Test User B");

  await wait(150);
  const aLoggedIn = a.messages.some((message) => message.type === "login_success");
  const bLoggedIn = b.messages.some((message) => message.type === "login_success");

  if (!aLoggedIn || !bLoggedIn) {
    throw new Error("Both users must login before broadcast testing.");
  }

  const encryptedFixture = encryptedMessageFixture();
  send(a.socket, { type: "encrypted_message", message: encryptedFixture });
  await wait(150);

  const received = b.messages.some((message) => (
    message.type === "encrypted_message" &&
    message.message.username === "Test User A" &&
    message.message.ciphertext === encryptedFixture.ciphertext &&
    !message.message.text
  ));

  if (!received) {
    throw new Error("Encrypted broadcast was not received by the second logged-in client.");
  }

  const stored = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  const persisted = stored.some((document) => (
    document.username === "Test User A" &&
    document.ciphertext === encryptedFixture.ciphertext &&
    !Object.prototype.hasOwnProperty.call(document, "text")
  ));

  if (!persisted) {
    throw new Error("Encrypted message was not persisted as a ciphertext document.");
  }

  send(a.socket, { type: "leave" });
  await wait(150);

  const leaveSeen = b.messages.some((message) => (
    message.type === "system" &&
    message.text === "Test User A left the group." &&
    Array.isArray(message.users) &&
    !message.users.includes("Test User A")
  ));

  b.socket.destroy();

  if (!leaveSeen) {
    throw new Error("Leave notification or updated user list was not received.");
  }

  console.log("Login, encrypted persistence, broadcast, and leave smoke test passed.");
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
