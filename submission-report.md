---
title: "Real-Time Group Chat Application using WebSockets"
author: |
  Praveen Kumar Verma  
  ID: 12341630  
  Email: praveenv@iitbhilai.ac.in
date: "August 14, 2026"
geometry: margin=0.7in
fontsize: 10pt
---

# Real-Time Group Chat Application using WebSockets

## Student Details

**Name:** Praveen Kumar Verma  
**ID:** 12341630  
**Email:** praveenv@iitbhilai.ac.in

## Project Overview

This project implements a real-time group chat application using WebSockets. The application supports multiple users communicating simultaneously through one common chat room. A single backend server handles all incoming WebSocket connections, login requests, message broadcasting, join notifications, leave notifications, and graceful client disconnection handling.

Each user opens the same client URL in their own browser or device. After logging in with a username, the user is added to the common group room. Each user sees only their own chat interface, while all messages are broadcast in real time to every logged-in participant.

## Client URL for TA Testing

The application is hosted on the SSH machine:

```bash
ssh -p 2261 student@10.1.75.53
```

Client URL for testing:

```text
http://10.1.75.53:3000
```

If direct access to port `3000` is blocked, use SSH port forwarding:

```bash
ssh -L 3000:localhost:3000 -p 2261 student@10.1.75.53
```

Then open this local URL in the browser:

```text
http://localhost:3000
```

## How to Run

From the project directory:

```bash
cd realtime-group-chat
node server.js
```

Then open the client URL in multiple browsers, tabs, machines, or phones connected to the reachable network. Each user should login using a different username.

## Features Implemented

- User login before joining the chat room.
- Single common group room for all logged-in users.
- One visible chat interface per logged-in user.
- Real-time WebSocket message broadcasting.
- Username shown with each message.
- Online group member list.
- Join notification when a user enters the group.
- Leave button for voluntarily leaving the group.
- Leave notification when a user exits the group.
- Graceful handling of browser/tab close or unexpected client disconnection.
- Duplicate active usernames are rejected.
- Delete Login option clears the saved username from that browser/device.
- Smoke test script verifies login, message broadcast, and leave behavior.

## Application Architecture

The system follows a client-server architecture.

```text
+-------------------+          WebSocket           +-----------------------+
| Browser Client 1  | <--------------------------> |                       |
+-------------------+                              |                       |
                                                     |                       |
+-------------------+          WebSocket           |   Node.js Backend     |
| Browser Client 2  | <--------------------------> |   HTTP + WebSocket    |
+-------------------+                              |   Server              |
                                                     |                       |
+-------------------+          WebSocket           |                       |
| Browser Client 3  | <--------------------------> |                       |
+-------------------+                              |                       |
                                                     |                       |
+-------------------+          WebSocket           |                       |
| Browser Client 4  | <--------------------------> |                       |
+-------------------+                              +-----------------------+
```

### Backend Responsibilities

The backend is implemented in `server.js` using Node.js built-in modules only. It performs two main roles:

1. HTTP static file server: Serves `index.html`, `styles.css`, and `app.js` to clients.
2. WebSocket server: Handles WebSocket upgrade requests, login, message broadcasting, leave events, and disconnect cleanup.

The server maintains an in-memory `Map` of connected clients. Each client record stores:

- Unique socket id.
- Socket reference.
- Username.
- Login status.

Only logged-in users are included in the group member list and receive broadcast messages.

### Frontend Responsibilities

The frontend is implemented using plain HTML, CSS, and JavaScript.

The frontend provides:

- Login page.
- Chat interface after successful login.
- Online group member list.
- Message composer.
- Leave button.
- Delete Login button.
- Real-time UI updates from WebSocket messages.

The browser stores the last successful username in `localStorage` only for convenience. The Delete Login button removes this saved local value.

## Message Flow

### Login Flow

```text
Client opens page
Client enters username
Client creates WebSocket connection
Client sends { type: "login", username }
Server validates username
Server sends login_success to that client
Server broadcasts join notification to logged-in users
```

### Chat Message Flow

```text
Logged-in client sends { type: "message", text }
Server receives the message
Server attaches username, socket id, timestamp, and users list
Server broadcasts the message to all logged-in clients
Each client updates its chat interface immediately
```

### Leave Flow

```text
User clicks Leave
Client sends { type: "leave" }
Server removes the client from the group
Server closes that socket
Server broadcasts leave notification and updated user list
Client returns to login screen
```

### Unexpected Disconnect Flow

```text
Browser tab closes or network disconnects
Server receives socket close/end/error event
Server removes the client from the group
Server broadcasts leave notification and updated user list
```

## Testing

A dependency-free smoke test is included in `test-broadcast.js`. It creates two raw WebSocket clients, logs both in, verifies message broadcasting, sends a leave event, and verifies the remaining client receives the leave notification.

Run the server first:

```bash
node server.js
```

Then run:

```bash
node test-broadcast.js
```

Expected output:

```text
Login, broadcast, and leave smoke test passed.
```

# Source Code

## server.js

```javascript
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const clients = new Map();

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

  if (payload.type === "message") {
    const text = String(payload.text || "").trim();
    if (!text) return;

    broadcast({
      type: "message",
      id,
      username: client.username,
      text,
      sentAt: new Date().toISOString(),
      users: onlineUsers(),
    });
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
  });

  broadcast({
    type: "system",
    text: `${username} joined the group.`,
    users: onlineUsers(),
  });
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
});
```

## public/index.html

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Real-Time Group Chat</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main class="app-shell">
    <header class="topbar">
      <div>
        <p class="eyebrow">WebSocket common room</p>
        <h1>Real-Time Group Chat</h1>
      </div>
      <div class="server-state" id="serverState">Not logged in</div>
    </header>

    <section class="login-view" id="loginView" aria-label="Login">
      <form class="login-panel" id="loginForm">
        <h2>Login to join the group</h2>
        <label for="usernameInput">Username</label>
        <input id="usernameInput" type="text" maxlength="24" placeholder="Enter your name" autocomplete="name" required>
        <p class="form-error" id="loginError" role="alert"></p>
        <div class="login-actions">
          <button type="submit" id="loginButton">Login and Join</button>
          <button type="button" class="secondary-button" id="deleteLoginButton">Delete Login</button>
        </div>
      </form>
    </section>

    <section class="chat-view hidden" id="chatView" aria-label="Group chat room">
      <aside class="participants">
        <h2>Group Members</h2>
        <div class="users" id="usersList" aria-label="Online users"></div>
      </aside>

      <article class="client connected">
        <header class="client-header">
          <div>
            <span class="status-dot" aria-hidden="true"></span>
            <strong class="username" id="currentUsername"></strong>
          </div>
          <div class="header-actions">
            <span class="connection" id="connectionState">Online</span>
            <button type="button" class="leave-button" id="leaveButton">Leave</button>
          </div>
        </header>

        <div class="messages" id="messages" aria-live="polite"></div>

        <form class="composer" id="messageForm">
          <input class="message-input" id="messageInput" type="text" maxlength="240" placeholder="Type a message" autocomplete="off">
          <button type="submit">Send</button>
        </form>
      </article>
    </section>
  </main>

  <script src="app.js"></script>
</body>
</html>
```

## public/app.js

```javascript
const SAVED_USERNAME_KEY = "group-chat-username";

const loginView = document.querySelector("#loginView");
const chatView = document.querySelector("#chatView");
const loginForm = document.querySelector("#loginForm");
const loginButton = document.querySelector("#loginButton");
const deleteLoginButton = document.querySelector("#deleteLoginButton");
const usernameInput = document.querySelector("#usernameInput");
const loginError = document.querySelector("#loginError");
const serverState = document.querySelector("#serverState");
const currentUsername = document.querySelector("#currentUsername");
const connectionState = document.querySelector("#connectionState");
const leaveButton = document.querySelector("#leaveButton");
const usersList = document.querySelector("#usersList");
const messages = document.querySelector("#messages");
const messageForm = document.querySelector("#messageForm");
const messageInput = document.querySelector("#messageInput");

let socket;
let clientId = null;
let loggedInUsername = "";
let leavingByChoice = false;

setChatEnabled(false);
usernameInput.value = localStorage.getItem(SAVED_USERNAME_KEY) || "";
usernameInput.focus();

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const username = usernameInput.value.trim().replace(/\s+/g, " ");

  if (!username) {
    showLoginError("Enter a username to join the group.");
    return;
  }

  showLoginError("");
  connectAndLogin(username);
});

deleteLoginButton.addEventListener("click", () => {
  localStorage.removeItem(SAVED_USERNAME_KEY);
  usernameInput.value = "";
  showLoginError("Saved login deleted from this browser.");
  usernameInput.focus();
});

leaveButton.addEventListener("click", () => {
  leaveGroup();
});

messageForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = messageInput.value.trim();

  if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;

  socket.send(JSON.stringify({ type: "message", text }));
  messageInput.value = "";
  messageInput.focus();
});

function connectAndLogin(username) {
  loginButton.disabled = true;
  deleteLoginButton.disabled = true;
  serverState.textContent = "Connecting...";
  leavingByChoice = false;

  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${window.location.host}/ws`);

  socket.addEventListener("open", () => {
    serverState.textContent = "Logging in...";
    socket.send(JSON.stringify({ type: "login", username }));
  });

  socket.addEventListener("message", (event) => {
    const payload = JSON.parse(event.data);

    if (payload.type === "login_success") {
      clientId = payload.id;
      loggedInUsername = payload.username;
      localStorage.setItem(SAVED_USERNAME_KEY, loggedInUsername);
      currentUsername.textContent = loggedInUsername;
      loginView.classList.add("hidden");
      chatView.classList.remove("hidden");
      serverState.textContent = "In group";
      connectionState.textContent = "Online";
      setChatEnabled(true);
      renderUsers(payload.users || []);
      messages.replaceChildren();
      addSystemMessage(`You joined as ${loggedInUsername}.`);
      messageInput.focus();
      return;
    }

    if (payload.type === "login_error") {
      socket.close();
      loginButton.disabled = false;
      deleteLoginButton.disabled = false;
      serverState.textContent = "Not logged in";
      showLoginError(payload.text);
      return;
    }

    if (payload.type === "error") {
      addSystemMessage(payload.text);
      return;
    }

    if (payload.users) {
      renderUsers(payload.users);
    }

    if (payload.type === "system") {
      addSystemMessage(payload.text);
      return;
    }

    if (payload.type === "message") {
      addChatMessage(payload, payload.id === clientId);
    }
  });

  socket.addEventListener("close", () => {
    setChatEnabled(false);
    loginButton.disabled = false;
    deleteLoginButton.disabled = false;

    if (leavingByChoice) {
      resetToLogin("You left the group.");
      return;
    }

    connectionState.textContent = "Disconnected";
    serverState.textContent = loggedInUsername ? "Disconnected" : "Not logged in";
  });

  socket.addEventListener("error", () => {
    setChatEnabled(false);
    loginButton.disabled = false;
    deleteLoginButton.disabled = false;
    serverState.textContent = "Connection error";
    if (!loggedInUsername) {
      showLoginError("Could not connect to the chat server.");
    }
  });
}

function leaveGroup() {
  if (!socket) {
    resetToLogin("You are not in the group.");
    return;
  }

  leavingByChoice = true;
  setChatEnabled(false);
  leaveButton.disabled = true;
  serverState.textContent = "Leaving...";

  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "leave" }));
  } else {
    socket.close();
    resetToLogin("You left the group.");
  }
}

function resetToLogin(message) {
  clientId = null;
  loggedInUsername = "";
  socket = null;
  leavingByChoice = false;
  currentUsername.textContent = "";
  connectionState.textContent = "Offline";
  usersList.replaceChildren();
  messages.replaceChildren();
  messageInput.value = "";
  leaveButton.disabled = false;
  setChatEnabled(false);
  chatView.classList.add("hidden");
  loginView.classList.remove("hidden");
  serverState.textContent = "Not logged in";
  showLoginError(message || "");
  usernameInput.focus();
}

function renderUsers(onlineUsers) {
  usersList.replaceChildren(
    ...onlineUsers.map((name) => {
      const pill = document.createElement("span");
      pill.className = "user-pill";
      pill.textContent = name;
      return pill;
    })
  );
}

function addSystemMessage(text) {
  const item = document.createElement("div");
  item.className = "message system";
  item.textContent = text;
  messages.appendChild(item);
  messages.scrollTop = messages.scrollHeight;
}

function addChatMessage(payload, isOwnMessage) {
  const item = document.createElement("div");
  item.className = `message${isOwnMessage ? " own" : ""}`;

  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.innerHTML = "<span></span><span></span>";
  meta.children[0].textContent = isOwnMessage ? "You" : payload.username;
  meta.children[1].textContent = new Date(payload.sentAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = payload.text;

  item.append(meta, text);
  messages.appendChild(item);
  messages.scrollTop = messages.scrollHeight;
}

function setChatEnabled(enabled) {
  messageInput.disabled = !enabled;
  messageForm.querySelector("button").disabled = !enabled;
  leaveButton.disabled = !enabled;
}

function showLoginError(text) {
  loginError.textContent = text;
}
```

## public/styles.css

```css
:root {
  color-scheme: light;
  --bg: #f4f7fb;
  --ink: #172033;
  --muted: #667085;
  --line: #d9e2ee;
  --panel: #ffffff;
  --accent: #116466;
  --accent-strong: #0b4f51;
  --warn: #b54708;
  --shadow: 0 16px 40px rgba(23, 32, 51, 0.1);
}

* {
  box-sizing: border-box;
}

body {
  min-height: 100vh;
  margin: 0;
  background: linear-gradient(135deg, #f4f7fb 0%, #ecf3ef 48%, #f8f1e8 100%);
  color: var(--ink);
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

button,
input {
  font: inherit;
}

.app-shell {
  width: min(1120px, 100%);
  min-height: 100vh;
  margin: 0 auto;
  padding: 24px;
}

.topbar {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.eyebrow {
  margin: 0 0 6px;
  color: var(--accent);
  font-size: 0.78rem;
  font-weight: 800;
  letter-spacing: 0;
  text-transform: uppercase;
}

h1,
h2 {
  margin: 0;
  line-height: 1;
}

h1 {
  font-size: clamp(1.7rem, 3vw, 3rem);
}

h2 {
  font-size: 1.05rem;
}

.hidden {
  display: none !important;
}

.server-state {
  min-width: 150px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--muted);
  text-align: center;
  font-weight: 700;
}

.login-view {
  display: grid;
  min-height: 62vh;
  place-items: center;
}

.login-panel {
  display: grid;
  gap: 14px;
  width: min(430px, 100%);
  padding: 24px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  box-shadow: var(--shadow);
}

.login-panel label {
  color: var(--muted);
  font-size: 0.9rem;
  font-weight: 800;
}

.login-panel input,
.message-input {
  min-width: 0;
  height: 42px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 0 12px;
  color: var(--ink);
  outline: none;
}

.login-panel input:focus,
.message-input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(17, 100, 102, 0.14);
}

.form-error {
  min-height: 20px;
  margin: -4px 0 0;
  color: #b42318;
  font-size: 0.86rem;
  font-weight: 700;
}

.chat-view {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 18px;
  align-items: stretch;
}

.participants,
.client {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  box-shadow: var(--shadow);
}

.participants {
  padding: 16px;
}

.users {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}

.user-pill {
  max-width: 210px;
  overflow: hidden;
  padding: 6px 9px;
  border: 1px solid #bfd6d7;
  border-radius: 999px;
  color: var(--accent-strong);
  font-size: 0.78rem;
  font-weight: 800;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.client {
  display: grid;
  grid-template-rows: auto minmax(420px, 1fr) auto;
  min-height: 620px;
}

.client-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px;
  border-bottom: 1px solid var(--line);
}

.client-header div {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.username {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-dot {
  width: 10px;
  height: 10px;
  flex: 0 0 10px;
  border-radius: 999px;
  background: var(--warn);
}

.client.connected .status-dot {
  background: #14804a;
}

.connection {
  color: var(--muted);
  font-size: 0.82rem;
  font-weight: 700;
}

.messages {
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
  padding: 16px;
  background: #fbfcfe;
}

.message {
  width: fit-content;
  max-width: 78%;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #ffffff;
}

.message.own {
  align-self: flex-end;
  border-color: #b8d5d6;
  background: #eaf6f6;
}

.message.system {
  align-self: center;
  max-width: 100%;
  border-color: #ead4b8;
  background: #fff7ed;
  color: #8a4b10;
  font-size: 0.84rem;
  font-weight: 700;
}

.message-meta {
  display: flex;
  gap: 8px;
  margin-bottom: 4px;
  color: var(--muted);
  font-size: 0.76rem;
  font-weight: 800;
}

.message-text {
  overflow-wrap: anywhere;
  line-height: 1.4;
}

.composer {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 10px;
  padding: 14px;
  border-top: 1px solid var(--line);
  background: #ffffff;
}

button {
  height: 42px;
  border: 0;
  border-radius: 8px;
  padding: 0 16px;
  background: var(--accent);
  color: #ffffff;
  cursor: pointer;
  font-weight: 800;
}

button:hover {
  background: var(--accent-strong);
}

button:disabled,
.message-input:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

@media (max-width: 760px) {
  .app-shell {
    padding: 16px;
  }

  .topbar {
    align-items: stretch;
    flex-direction: column;
  }

  .server-state {
    width: 100%;
  }

  .chat-view {
    grid-template-columns: 1fr;
  }

  .client {
    grid-template-rows: auto minmax(360px, 1fr) auto;
    min-height: 520px;
  }
}

.login-actions,
.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.login-actions {
  display: grid;
  grid-template-columns: 1fr auto;
}

.secondary-button,
.leave-button {
  border: 1px solid var(--line);
  background: #ffffff;
  color: var(--ink);
}

.secondary-button:hover,
.leave-button:hover {
  background: #f8fafc;
}

.leave-button {
  height: 34px;
  padding: 0 12px;
  color: #b42318;
}

@media (max-width: 520px) {
  .login-actions {
    grid-template-columns: 1fr;
  }

  .header-actions {
    align-items: flex-end;
    flex-direction: column;
  }
}
```

## test-broadcast.js

```javascript
const net = require("net");
const crypto = require("crypto");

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

  send(a.socket, { type: "message", text: "Hello from smoke test" });
  await wait(150);

  const received = b.messages.some((message) => (
    message.type === "message" &&
    message.username === "Test User A" &&
    message.text === "Hello from smoke test"
  ));

  if (!received) {
    throw new Error("Broadcast message was not received by the second logged-in client.");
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

  console.log("Login, broadcast, and leave smoke test passed.");
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
```
