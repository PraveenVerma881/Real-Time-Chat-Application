const SAVED_USERNAME_KEY = "group-chat-username";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const loginView = document.querySelector("#loginView");
const chatView = document.querySelector("#chatView");
const loginForm = document.querySelector("#loginForm");
const loginButton = document.querySelector("#loginButton");
const deleteLoginButton = document.querySelector("#deleteLoginButton");
const usernameInput = document.querySelector("#usernameInput");
const roomKeyInput = document.querySelector("#roomKeyInput");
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
let roomPassphrase = "";
let signingKeyPair = null;

setChatEnabled(false);
usernameInput.value = localStorage.getItem(SAVED_USERNAME_KEY) || "";
usernameInput.focus();

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const username = usernameInput.value.trim().replace(/\s+/g, " ");
  const roomKey = roomKeyInput.value;

  if (!username) {
    showLoginError("Enter a username to join the group.");
    return;
  }

  if (roomKey.length < 6) {
    showLoginError("Enter a room key with at least 6 characters.");
    return;
  }

  showLoginError("");
  await connectAndLogin(username, roomKey);
});

deleteLoginButton.addEventListener("click", () => {
  localStorage.removeItem(SAVED_USERNAME_KEY);
  usernameInput.value = "";
  roomKeyInput.value = "";
  showLoginError("Saved login deleted from this browser.");
  usernameInput.focus();
});

leaveButton.addEventListener("click", () => {
  leaveGroup();
});

messageForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = messageInput.value.trim();

  if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;

  try {
    const message = await encryptAndSignMessage(text);
    socket.send(JSON.stringify({ type: "encrypted_message", message }));
    messageInput.value = "";
    messageInput.focus();
  } catch (error) {
    addSystemMessage(`Encryption failed: ${error.message}`);
  }
});

async function connectAndLogin(username, roomKey) {
  loginButton.disabled = true;
  deleteLoginButton.disabled = true;
  serverState.textContent = "Preparing keys...";
  leavingByChoice = false;
  roomPassphrase = roomKey;
  signingKeyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );

  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${window.location.host}/ws`);

  socket.addEventListener("open", () => {
    serverState.textContent = "Logging in...";
    socket.send(JSON.stringify({ type: "login", username }));
  });

  socket.addEventListener("message", async (event) => {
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
      addSystemMessage(`You joined as ${loggedInUsername}. Stored messages are decrypted locally.`);
      await renderHistory(payload.history || []);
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

    if (payload.type === "encrypted_message") {
      await decryptVerifyAndRender(payload.message);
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

async function encryptAndSignMessage(plainText) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keys = await deriveMessageKeys(roomPassphrase, salt);
  const clientSentAt = new Date().toISOString();
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    keys.encryptionKey,
    textEncoder.encode(plainText)
  );

  const ciphertext = bytesToBase64(new Uint8Array(encrypted));
  const ivText = bytesToBase64(iv);
  const saltText = bytesToBase64(salt);
  const signedData = canonicalMessage(loggedInUsername, clientSentAt, ivText, saltText, ciphertext);
  const hmac = await crypto.subtle.sign("HMAC", keys.hmacKey, textEncoder.encode(signedData));
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKeyPair.privateKey,
    textEncoder.encode(signedData)
  );
  const publicKey = await crypto.subtle.exportKey("jwk", signingKeyPair.publicKey);

  return {
    clientSentAt,
    ciphertext,
    iv: ivText,
    salt: saltText,
    hmac: bytesToBase64(new Uint8Array(hmac)),
    signature: bytesToBase64(new Uint8Array(signature)),
    publicKey: JSON.stringify(publicKey),
  };
}

async function renderHistory(history) {
  if (history.length > 0) {
    addSystemMessage(`Loaded ${history.length} encrypted stored message${history.length === 1 ? "" : "s"}.`);
  }

  for (const document of history) {
    await decryptVerifyAndRender(document);
  }
}

async function decryptVerifyAndRender(document) {
  try {
    const salt = base64ToBytes(document.salt);
    const iv = base64ToBytes(document.iv);
    const ciphertext = base64ToBytes(document.ciphertext);
    const keys = await deriveMessageKeys(roomPassphrase, salt);
    const signedData = canonicalMessage(
      document.username,
      document.clientSentAt,
      document.iv,
      document.salt,
      document.ciphertext
    );

    const hmacOk = await crypto.subtle.verify(
      "HMAC",
      keys.hmacKey,
      base64ToBytes(document.hmac),
      textEncoder.encode(signedData)
    );

    if (!hmacOk) {
      addTamperWarning(document, "HMAC integrity check failed");
      return;
    }

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      JSON.parse(document.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const signatureOk = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      base64ToBytes(document.signature),
      textEncoder.encode(signedData)
    );

    if (!signatureOk) {
      addTamperWarning(document, "digital signature verification failed");
      return;
    }

    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      keys.encryptionKey,
      ciphertext
    );

    addChatMessage({
      id: document.senderId,
      username: document.username,
      text: textDecoder.decode(decrypted),
      sentAt: document.sentAt,
      verified: true,
    }, document.senderId === clientId);
  } catch (error) {
    addTamperWarning(document, "decryption failed or room key is incorrect");
  }
}

async function deriveMessageKeys(passphrase, salt) {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" },
    baseKey,
    512
  );
  const bytes = new Uint8Array(bits);
  const encryptionKey = await crypto.subtle.importKey(
    "raw",
    bytes.slice(0, 32),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"]
  );
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    bytes.slice(32),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );

  return { encryptionKey, hmacKey };
}

function canonicalMessage(username, clientSentAt, iv, salt, ciphertext) {
  return JSON.stringify({ username, clientSentAt, iv, salt, ciphertext });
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
  roomPassphrase = "";
  signingKeyPair = null;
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

function addTamperWarning(document, reason) {
  addSystemMessage(`Could not open stored message from ${document.username}: ${reason}.`);
}

function addChatMessage(payload, isOwnMessage) {
  const item = document.createElement("div");
  item.className = `message${isOwnMessage ? " own" : ""}`;

  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.innerHTML = "<span></span><span></span><span></span>";
  meta.children[0].textContent = isOwnMessage ? "You" : payload.username;
  meta.children[1].textContent = new Date(payload.sentAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  meta.children[2].textContent = payload.verified ? "verified" : "";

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

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
