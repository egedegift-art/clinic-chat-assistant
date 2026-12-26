# Security

**Reporting.** Please don't open a public issue. Use **Report a vulnerability** on this repository's Security tab, and say how to reproduce it.

**What matters most here**

- A way to read another client's chat, or to write to clients.
- A way to get past the check on Meta's signature.
- A message that makes the assistant send a price, link or account number that isn't in `clinic.yaml`.

**If you run this**

- Keep `.env` private. If it leaks, replace every key in it.
- `data/chats.db` holds client chats and isn't encrypted. Turn on disk encryption on the server, and limit who can sign in to it.
- Whoever holds the alert phone can write to clients. Lock it.
- Install updates for the server, Docker and this project.
