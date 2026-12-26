# Clinic Chat Assistant

Answers a clinic's WhatsApp messages day and night, takes booking requests, and hands over to a person when it should. Everything about the clinic lives in one file, [`clinic.yaml`](clinic.yaml).

```yaml
services:
  - name: Hot Stone Massage
    price: 120
    duration: 75 minutes
```

> **Client:** Good morning, how much is a hot stone massage?
>
> **Robin:** Good morning, I'm Robin, the virtual assistant at Cedar & Sage. A Hot Stone Massage is $120 for 75 minutes. Would you like to book one?

Cedar & Sage is an invented clinic. Replies are written by [Claude](https://platform.claude.com), and sent through Meta's WhatsApp Cloud API.

## What it does

- **Answers from your file only.** Prices, hours, address and policies come from `clinic.yaml`. It hands over when the answer isn't there.
- **Checks every reply in code before it goes out.** A price, discount, link or account number that isn't in your file stops the reply. So does a real price on the wrong treatment.
- **Knows when to step back.** Medical questions, complaints and payment problems go to a person. Then it stays quiet in that chat.
- **Lets staff answer from their own phone.** They swipe on the alert and type, and the client gets it in the same chat.
- **Treats emergencies separately.** Phrases you choose get your emergency message at once, without waiting for the AI.
- **Tells the truth about itself.** It says it is a virtual assistant when a client asks, and there is no setting to change that.
- **Follows up once.** An interested client who goes quiet gets one polite message within WhatsApp's 24 hours, at a time of day you allow.
- **Handles hidden phone numbers.** WhatsApp now lets people hide their number from businesses, and those clients still get answers.

## Try it in five minutes

You need [Node.js](https://nodejs.org) 22.13 or newer, and a Claude API key. No WhatsApp account is needed for this part.

```bash
npm install
cp .env.example .env     # then add your ANTHROPIC_API_KEY
npm run chat
```

You play the client, and the assistant answers in your terminal.

To put it on a real WhatsApp number, follow the [setup guide](docs/SETUP.md). It is written for clinic owners.

## Commands

| Command | What it does |
|---|---|
| `npm run chat` | Practice chat in the terminal |
| `npm run check` | Finds mistakes in `clinic.yaml` and `.env` |
| `npm run samples` | Plays the sample client chats with scripted answers. Add `-- --live` for real ones |
| `npm run connect` | Checks your Meta details, and asks Meta to send you messages |
| `npm start` | Runs the assistant |
| `npm run bookings` | Lists booking requests |
| `npm run forget -- 15550100123` | Deletes one client's chat |
| `npm test` | Runs the tests |

## How a message is handled

1. Meta delivers it to `/webhook`. The signature is checked, and the message is saved before anything else happens.
2. The assistant waits four seconds, in case the client is still typing.
3. Emergencies, "stop", voice notes, pictures and chats that staff have taken over are handled by rules, without the AI.
4. For anything else, Claude writes a reply and picks one of three actions: reply, booking or handover.
5. The reply is checked against `clinic.yaml`. A bad draft gets one rewrite. After a second bad draft, a person takes over.

| File | Job |
|---|---|
| `src/server.js` | Web address that Meta calls |
| `src/whatsapp.js` | Everything about Meta's format |
| `src/assistant.js` | Decides what happens to each message |
| `src/prompt.js`, `src/brain.js` | What Claude is told, and the call to it |
| `src/guards.js` | Checks on every reply |
| `src/config.js` | Reads and explains `clinic.yaml` |
| `src/store.js` | Chats and bookings, in SQLite |

It has two dependencies: the Claude SDK and a YAML reader.

## What it can't do

- **It is new.** The tests cover the whole program with stand-ins for Meta and Claude. It has not yet run on a live WhatsApp number.
- **It doesn't see your calendar.** It takes booking requests, and staff confirm them.
- **The price check has gaps.** It finds sums with a currency sign or word, like "$85" or "85 dollars". It misses "it's 85" and "eighty-five dollars".
- **The check on claiming to be a person only knows English.** In other languages, only the instructions to the AI prevent it.
- **It can't listen to voice notes or look at pictures.**
- **It is not a medical device, and gives no medical advice.** The emergency list only catches the phrases you put in it.

## Privacy

Chats can hold health details. They are stored in one file on your server, and deleted after the number of days you set. Messages also pass through Meta and Anthropic, under their own terms. Check what the law in your country asks of a clinic before you go live.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). This project is independent. It is not made or endorsed by Meta, WhatsApp or Anthropic.
