# Real-Time Group Chat

This project demonstrates a real-time common-room group chat using WebSockets, login, encrypted persistent storage, integrity checks, and digital signatures.

## Features

- One Node.js backend handles HTTP and WebSocket connections.
- A user must login with a username before joining the group.
- Each browser tab/window shows only that logged-in user's own chat interface.
- Open four browser tabs/windows to represent four simultaneous users.
- Messages are broadcast to every logged-in participant in real time.
- Each message shows the sender username and time.
- Join and leave notifications are broadcast to the group.
- Duplicate active usernames are rejected so participants are identifiable.
- Users can leave the group with a Leave button.
- Saved login username can be deleted from the browser.
- Client disconnections are handled gracefully and the online user list updates.
- Persistence stores message documents in `data/messages.json`, a MongoDB-like JSON document collection.
- Message plaintext is encrypted in the browser before sending to the server.
- The server stores and broadcasts only ciphertext, IV, salt, HMAC, public key, and digital signature.
- Clients decrypt stored and live messages locally using the shared room key.
- HMAC-SHA-256 detects message modification or an incorrect room key.
- ECDSA P-256 digital signatures verify that the encrypted message was signed by the sender's browser key.

## Run

```bash
node server.js
```

Open this URL in separate tabs/windows for each user:

```text
http://localhost:3000
```

Login with a different username in each tab. All users who should read the same chat history must enter the same Room Key. The Room Key is never sent to the server.

## Persistence

Stored messages are saved in:

```text
data/messages.json
```

Each stored record is shaped like a MongoDB-style document:

```json
{
  "_id": "uuid",
  "type": "encrypted_message",
  "username": "Aarav",
  "senderId": "socket-id",
  "sentAt": "server timestamp",
  "clientSentAt": "client timestamp",
  "algorithm": "AES-256-GCM + HMAC-SHA-256 + ECDSA-P-256",
  "ciphertext": "base64 encrypted text",
  "iv": "base64 iv",
  "salt": "base64 salt",
  "hmac": "base64 hmac",
  "signature": "base64 digital signature",
  "publicKey": "sender public key"
}
```

The database file does not contain readable plaintext chat messages.

## Encryption and Decryption

The frontend uses the Web Crypto API:

- `PBKDF2` derives keys from the shared Room Key and a per-message random salt.
- `AES-GCM` encrypts/decrypts the message text.
- A fresh random IV is generated for every message.
- Decryption happens only in the browser after the user enters the correct Room Key.

## Integrity and Digital Signature

For every encrypted message:

- The browser computes an `HMAC-SHA-256` over canonical message fields.
- The browser signs the same canonical fields using `ECDSA P-256`.
- Receiving clients verify the HMAC before decrypting.
- Receiving clients verify the digital signature using the sender public key.
- If stored data is modified, verification/decryption fails and the UI shows a warning instead of displaying the message.

## Smoke Test

With the server running, verify login, persistence, backend broadcasting, and leave handling:

```bash
node test-broadcast.js
```

Expected output:

```text
Login, encrypted persistence, broadcast, and leave smoke test passed.
```
