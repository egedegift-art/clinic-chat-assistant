# Contributing

Bug reports, clinic experiences and code are all welcome.

**Reporting a problem.** Say what the client wrote, what the assistant did, and what you expected. Change names, numbers and health details first. Never paste a real chat or your `.env`.

**Changing code**

1. Run `npm install`, then `npm test`. The tests need no keys and no internet.
2. Add a test that fails without your change.
3. If you change what Claude is told, also run `npm run samples -- --live` and say what you saw. This uses your API key.
4. Keep new settings in `clinic.yaml`, with a note a clinic owner would understand.

**Two rules that stay**

- The assistant never claims to be a person.
- A check in `src/guards.js` is only loosened with a test that shows why it was wrong.

Sample data must be invented. For phone numbers, use 555-0100 to 555-0199.
