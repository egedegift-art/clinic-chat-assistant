# Setup guide

This guide takes you from nothing to an assistant that answers your clinic's WhatsApp. You don't need to write code, but you will type a few commands. Steps 3 to 6 are easier with someone who has set up a website before.

Meta's pages change often. This guide was checked against Meta's documentation on 26 December 2026, but not yet by going through every page with a live number. If a button has another name, look for the closest one.

**You will need**

- A computer for steps 1 and 2.
- A Claude API account, with a payment method.
- A small server that is always on, and a web address for it. Many hosts sell both.
- A Meta business account, with a payment method for WhatsApp.
- A phone number for the assistant, and a second one for alerts.

## Before you start: which number

**A number can't be in the WhatsApp phone app and in this setup at the same time.** Meta only lets you add a number after its WhatsApp account has been deleted from the phone. So use a new number, not the one your clients already write to.

**The number must be able to get a text or a call.** Meta sends a code to it.

**Staff won't have an app for the new number.** Instead, alerts go to another phone, such as the clinic's current WhatsApp. Staff swipe right on an alert and type, and the assistant passes it on.

There is one exception. Some companies that are official Meta partners can connect a number that stays in the WhatsApp Business app. If a partner has done that for you, set `staff_reply_from: clinic phone` in `clinic.yaml`. Also switch on `smb_message_echoes` in step 5, so the assistant can tell when staff type.

## What it costs

- **Claude:** you pay for each reply. See the [prices](https://platform.claude.com/docs/en/about-claude/pricing), and check your spending in the Claude Console after a day of practice.
- **WhatsApp:** since 1 October 2026, Meta charges for each message delivered, replies included. Messages are free for a while after someone taps a click-to-WhatsApp ad. See [Meta's prices](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing).
- **Alerts to staff** are WhatsApp messages too, and cost the same way.
- **The server and web address** are paid to your host.

**Without a payment method, Meta doesn't deliver your replies.** Add one in WhatsApp Manager before you test.

## Step 1. Try it on your computer

1. Install [Node.js](https://nodejs.org), version 22.13 or newer.
2. Download this project and unzip it.
3. Open a terminal in that folder. On Windows, right-click the folder and pick **Open in Terminal**. On a Mac, right-click it and pick **New Terminal at Folder**.
4. Type these, one at a time:

   ```bash
   npm install
   cp .env.example .env
   ```

5. Create an API key at [platform.claude.com](https://platform.claude.com).
6. Open the file `.env` in a text editor, and paste the key after `ANTHROPIC_API_KEY=`. If you can't see the file, turn on hidden files.
7. Type `npm run chat`. You are now a client of the sample clinic, so ask for a price.

## Step 2. Describe your clinic

1. Open `clinic.yaml` in a text editor.
2. Replace the sample clinic with yours. Notes in the file explain each part.
3. Save it, and type `npm run check`. It lists anything that needs fixing.
4. Type `npm run chat` again, and try to catch the assistant out. Ask about price, location, booking, a medical question, a discount, and something you don't offer.

Three things that trip people up:

- Keep the spaces at the start of each line.
- If your text has a colon in it, put quote marks around the whole text.
- Prices are quoted exactly as you write them, so write "from $300" if that's what you mean.

## Step 3. Create the Meta app

1. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) and click **Create App**.
2. Pick the use case **Connect with customers through WhatsApp**.
3. Pick your business, and finish creating the app.
4. Click **Start using the API**, then open **API Setup**.
5. Pick or create a WhatsApp Business account, and add your new phone number. Meta sends it a code.
6. Copy these into `.env`:

   | What Meta calls it | Where it goes in `.env` |
   |---|---|
   | Phone number ID | `WHATSAPP_PHONE_NUMBER_ID` |
   | WhatsApp Business Account ID, or Messaging account ID | `WHATSAPP_BUSINESS_ACCOUNT_ID` |
   | App secret, under **App settings**, then **Basic** | `WHATSAPP_APP_SECRET` |

7. Make up a long password, and put it after `WHATSAPP_VERIFY_TOKEN=`.

**Then create the access token.** The one on the API Setup page only lasts a short time, so make a longer one:

1. In Meta Business Settings, open **System users** and add one.
2. Click **Assign assets**. Give it full control of your app and of your WhatsApp account.
3. Click **Generate token**, and pick your app.
4. Tick `whatsapp_business_messaging` and `whatsapp_business_management`.
5. Copy the token into `.env`, after `WHATSAPP_TOKEN=`.

**Meta's guide sets this token to 60 days.** When it runs out, the assistant stops answering. Put a reminder in your calendar for a week before, then make a new one the same way.

## Step 4. Put it on your server

1. On the server, install [Docker](https://docs.docker.com/engine/install/).
2. Point your web address at the server, as your host explains. For example, `chat.yourclinic.com`.
3. In `.env`, put that address after `DOMAIN=`, without `https://`.
4. Copy the project folder to the server, with your `clinic.yaml` and `.env` in it.
5. In that folder on the server, type:

   ```bash
   docker compose up -d --build
   ```

6. Open `https://chat.yourclinic.com/health` in your browser, with your own address. It should say **ok**.

If it doesn't, type `docker compose logs` to see why.

Without Docker, run `npm install` and `npm start` on any host that runs Node.js. It needs an `https` address, and a disk that keeps files in `data/` when it restarts.

## Step 5. Connect WhatsApp

1. In your Meta app, open the WhatsApp **Configuration** page. It can be under **Use cases**, then **Customize**.
2. As the **Callback URL**, type your address followed by `/webhook`. For example, `https://chat.yourclinic.com/webhook`.
3. As the **Verify token**, type the password you made up for `WHATSAPP_VERIFY_TOKEN`.
4. Click **Verify and save**.
5. In the list of fields, switch on **messages**.
6. On the server, type:

   ```bash
   docker compose exec assistant npm run connect
   ```

   It should find your number and say **Done**. If you skip this, no messages arrive.

7. If your app is still in development, publish it. Meta may not deliver real messages until you do, and can ask for the address of your privacy policy.

## Step 6. Send your first message

From your own phone, write to the new number and ask for a price. A reply should come within a minute.

If nothing comes, check these in order:

1. Does `/health` still say **ok**?
2. Does `docker compose logs assistant` show an error?
3. Is there a payment method in WhatsApp Manager?
4. Did `npm run connect` say **Done**?
5. Is **messages** switched on, and is the app published?

## Step 7. Set up staff alerts

1. In `clinic.yaml`, put the alert phone after `alert_number`, in quote marks and with its country code. It can't be the assistant's own number.
2. WhatsApp only lets a business start a chat with an approved template. In WhatsApp Manager, open **Message templates** and create one:

   - **Category:** Utility
   - **Name:** `staff_alert`
   - **Language:** English (US)
   - **Text:**

     ```
     New update from your chat assistant. Your chat with {{1}} ({{2}}) needs a team member. Reason: {{3}}. To answer, swipe right on this message and type.
     ```

   - **Examples for the blanks:** Dana, +15550100123, Asks about an allergy

3. Once Meta approves it, put `staff_alert` after `alert_template` in `clinic.yaml`.
4. Restart, so the change is picked up:

   ```bash
   docker compose restart assistant
   ```

**How staff use it**

- **To answer a client:** swipe right on any message about them, and type. Only text is passed on.
- **To give the chat back to the assistant:** swipe right, and type `done`. Otherwise it stays quiet for the hours you set.
- **After 24 hours:** WhatsApp blocks the reply, and the assistant tells you. Call the client instead.

Alerts can mention health details. Use a phone that only your team can open.

## Step 8. Test before you announce it

Write from a phone that isn't the alert phone, and tick these off:

- [ ] A price question gets the right price.
- [ ] A booking asks for name, day and time, and an alert arrives.
- [ ] "Are you a bot?" gets a truthful answer.
- [ ] A medical question is handed over, and an alert arrives.
- [ ] Swiping on that alert and typing reaches the client.
- [ ] After that, the assistant stays quiet in that chat.
- [ ] A voice note gets a request to type.
- [ ] Staff know who watches the alert phone, and when.

## Changing things later

Edit `clinic.yaml` on the server, then restart as in step 7.

- **To pause the assistant:** `docker compose stop assistant`. Clients get no answer meanwhile. When you start it again, Meta delivers what it missed in the last few days, and staff get an alert for anything over 12 hours old.
- **To see booking requests:** `docker compose exec assistant npm run bookings`
- **To delete a client who asks:** `docker compose exec assistant npm run forget -- 15550100123`. This clears them from the assistant only, not from your phones or from Meta.

## A second follow-up, after 24 hours

This is off, and most clinics can leave it off. It needs an approved **Marketing** template with two blanks, for the client's name and the treatment. You may only send it to people who agreed to get messages from you. Set it under `followups: second` in `clinic.yaml`.
