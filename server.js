const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = process.env.CHAT_DB_FILE || path.join(DATA_DIR, "messages.json");
const clients = new Map();
let messageDocuments = loadMessages();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
};

const server = http.createServer((req, res) => {
  const requestedPath = req.url === "/" ? "/index.html" : req.url.split("?")[0];
  const safePath = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    res.writeHead(200, {
      "Content-Type": MIME_TYPES[path.extname(filePath)] || "application/octet-stream",
    });
    res.end(content);
  });
});

server.on("upgrade", (req, socket) => {
  if (req.url !== "/ws" || req.headers.upgrade?.toLowerCase() !== "websocket") {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");

  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "",
    "",
  ].join("\r\n"));

  const id = crypto.randomUUID();
  clients.set(id, { id, socket, username: null, loggedIn: false });

  socket.on("data", (buffer) => handleFrame(id, buffer));
  socket.on("close", () => removeClient(id));
  socket.on("end", () => removeClient(id));
  socket.on("error", () => removeClient(id));
});

function handleFrame(id, buffer) {
  const client = clients.get(id);
  if (!client) return;

  const message = decodeFrame(buffer);
  if (!message) return;

  let payload;
  try {
    payload = JSON.parse(message);
  } catch {
    send(client, { type: "error", text: "Invalid message format." });
    return;
  }

  if (payload.type === "login") {
    loginClient(client, payload.username);
    return;
  }

  if (!client.loggedIn) {
    send(client, { type: "error", text: "Please login before sending messages." });
    return;
  }

  if (payload.type === "leave") {
    removeClient(id);
    client.socket.end();
    return;
  }

  if (payload.type === "encrypted_message") {
    const document = createMessageDocument(client, payload.message);
    if (!document) {
      send(client, { type: "error", text: "Encrypted message payload is incomplete." });
      return;
    }

    messageDocuments.push(document);
    saveMessages(messageDocuments);
    broadcast({ type: "encrypted_message", message: document, users: onlineUsers() });
  }
}

function loginClient(client, rawUsername) {
  const username = cleanUsername(rawUsername);
  if (!username) {
    send(client, { type: "login_error", text: "Enter a username to join the group." });
    return;
  }

  const nameTaken = [...clients.values()].some((item) => (
    item.id !== client.id && item.loggedIn && item.username.toLowerCase() === username.toLowerCase()
  ));

  if (nameTaken) {
    send(client, { type: "login_error", text: "That username is already in the group." });
    return;
  }

  client.username = username;
  client.loggedIn = true;

  send(client, {
    type: "login_success",
    id: client.id,
    username,
    users: onlineUsers(),
    history: messageDocuments,
  });

  broadcast({
    type: "system",
    text: `${username} joined the group.`,
    users: onlineUsers(),
  });
}

function createMessageDocument(client, message) {
  if (!message || typeof message !== "object") return null;

  const required = ["ciphertext", "iv", "salt", "hmac", "signature", "publicKey", "clientSentAt"];
  const valid = required.every((key) => typeof message[key] === "string" && message[key].length > 0);
  if (!valid) return null;

  return {
    _id: crypto.randomUUID(),
    type: "encrypted_message",
    username: client.username,
    senderId: client.id,
    sentAt: new Date().toISOString(),
    clientSentAt: message.clientSentAt,
    algorithm: "AES-256-GCM + HMAC-SHA-256 + ECDSA-P-256",
    ciphertext: message.ciphertext,
    iv: message.iv,
    salt: message.salt,
    hmac: message.hmac,
    signature: message.signature,
    publicKey: message.publicKey,
  };
}

function removeClient(id) {
  const client = clients.get(id);
  if (!client) return;

  clients.delete(id);

  if (client.loggedIn) {
    broadcast({
      type: "system",
      text: `${client.username} left the group.`,
      users: onlineUsers(),
    });
  }
}

function onlineUsers() {
  return [...clients.values()]
    .filter((client) => client.loggedIn)
    .map((client) => client.username);
}

function cleanUsername(username) {
  return String(username || "").trim().replace(/\s+/g, " ").slice(0, 24);
}

function loadMessages() {
  try {
    if (!fs.existsSync(DB_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error(`Could not load message database: ${error.message}`);
    return [];
  }
}

function saveMessages(messages) {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(messages, null, 2));
}

function broadcast(payload) {
  const message = encodeFrame(JSON.stringify(payload));
  for (const client of clients.values()) {
    if (client.loggedIn && !client.socket.destroyed) {
      client.socket.write(message);
    }
  }
}

function send(client, payload) {
  if (!client.socket.destroyed) {
    client.socket.write(encodeFrame(JSON.stringify(payload)));
  }
}

function decodeFrame(buffer) {
  const opcode = buffer[0] & 0x0f;
  if (opcode === 0x8) return null;

  let offset = 2;
  let length = buffer[1] & 0x7f;

  if (length === 126) {
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    length = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
  }

  const isMasked = Boolean(buffer[1] & 0x80);
  const mask = isMasked ? buffer.slice(offset, offset + 4) : null;
  offset += isMasked ? 4 : 0;

  const payload = buffer.slice(offset, offset + length);
  if (mask) {
    for (let index = 0; index < payload.length; index += 1) {
      payload[index] ^= mask[index % 4];
    }
  }

  return payload.toString("utf8");
}

function encodeFrame(message) {
  const payload = Buffer.from(message);
  const length = payload.length;

  if (length < 126) {
    return Buffer.concat([Buffer.from([0x81, length]), payload]);
  }

  if (length < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
    return Buffer.concat([header, payload]);
  }

  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(length), 2);
  return Buffer.concat([header, payload]);
}

server.listen(PORT, () => {
  console.log(`Group chat server running at http://localhost:${PORT}`);
  console.log(`Encrypted message database: ${DB_FILE}`);
});
