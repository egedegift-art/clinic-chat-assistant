// Chats and bookings, kept in one SQLite file on the clinic's own server.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY,
    user_id TEXT UNIQUE,
    phone TEXT UNIQUE,
    profile_name TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    service TEXT NOT NULL DEFAULT '',
    follow_up INTEGER NOT NULL DEFAULT 0,
    booked INTEGER NOT NULL DEFAULT 0,
    opted_out INTEGER NOT NULL DEFAULT 0,
    quiet_until INTEGER NOT NULL DEFAULT 0,
    last_in INTEGER NOT NULL DEFAULT 0,
    emergency_at INTEGER NOT NULL DEFAULT 0,
    first_follow_up_at INTEGER NOT NULL DEFAULT 0,
    second_follow_up_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    whatsapp_id TEXT UNIQUE,
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    author TEXT NOT NULL CHECK (author IN ('client', 'assistant', 'staff')),
    type TEXT NOT NULL,
    body TEXT NOT NULL,
    at INTEGER NOT NULL,
    waiting INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS messages_by_contact ON messages (contact_id, id);
  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY,
    contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    service TEXT NOT NULL,
    day TEXT NOT NULL,
    time TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS staff_messages (
    whatsapp_id TEXT PRIMARY KEY,
    contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
    from_staff INTEGER NOT NULL,
    at INTEGER NOT NULL
  );
`;

const FIELDS = {
  profileName: "profile_name",
  name: "name",
  service: "service",
  followUp: "follow_up",
  booked: "booked",
  optedOut: "opted_out",
  quietUntil: "quiet_until",
  lastIn: "last_in",
  emergencyAt: "emergency_at",
  firstFollowUpAt: "first_follow_up_at",
  secondFollowUpAt: "second_follow_up_at",
};
const FLAGS = new Set(["followUp", "booked", "optedOut"]);

function toContact(row) {
  if (!row) return null;
  const contact = { id: row.id, userId: row.user_id, phone: row.phone };
  for (const [field, column] of Object.entries(FIELDS)) {
    contact[field] = FLAGS.has(field) ? row[column] === 1 : row[column];
  }
  return contact;
}

export function openStore(path = ":memory:") {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);

  const transaction = (work) => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  const byId = (id) => toContact(db.prepare("SELECT * FROM contacts WHERE id = ?").get(id));
  const byUserId = (userId) => userId && toContact(db.prepare("SELECT * FROM contacts WHERE user_id = ?").get(userId));
  const byPhone = (phone) => phone && toContact(db.prepare("SELECT * FROM contacts WHERE phone = ?").get(phone));

  /**
   * WhatsApp identifies a client by a user ID, a phone number, or both, and
   * can leave the phone number out. Both have to lead to the same chat.
   */
  function findOrCreateContact({ userId = null, phone = null }) {
    if (!userId && !phone) throw new Error("A client needs a user ID or a phone number.");
    return transaction(() => {
      const known = byUserId(userId);
      const sameNumber = byPhone(phone);
      if (known && sameNumber && known.id !== sameNumber.id) {
        if (sameNumber.userId) {
          // The number now belongs to someone else. Keep the two chats apart.
          db.prepare("UPDATE contacts SET phone = NULL WHERE id = ?").run(sameNumber.id);
        } else {
          for (const table of ["messages", "bookings", "staff_messages"]) {
            db.prepare(`UPDATE ${table} SET contact_id = ? WHERE contact_id = ?`).run(known.id, sameNumber.id);
          }
          db.prepare("DELETE FROM contacts WHERE id = ?").run(sameNumber.id);
          db.prepare("UPDATE contacts SET quiet_until = max(quiet_until, ?), opted_out = max(opted_out, ?), booked = max(booked, ?) WHERE id = ?").run(
            sameNumber.quietUntil,
            Number(sameNumber.optedOut),
            Number(sameNumber.booked),
            known.id,
          );
        }
        db.prepare("UPDATE contacts SET phone = ? WHERE id = ?").run(phone, known.id);
        return byId(known.id);
      }
      if (!known && sameNumber?.userId && userId) {
        // Same number, different person: a recycled number starts a new chat.
        db.prepare("UPDATE contacts SET phone = NULL WHERE id = ?").run(sameNumber.id);
        const { lastInsertRowid } = db.prepare("INSERT INTO contacts (user_id, phone) VALUES (?, ?)").run(userId, phone);
        return byId(lastInsertRowid);
      }
      const existing = known || sameNumber;
      if (!existing) {
        const { lastInsertRowid } = db.prepare("INSERT INTO contacts (user_id, phone) VALUES (?, ?)").run(userId, phone);
        return byId(lastInsertRowid);
      }
      db.prepare("UPDATE contacts SET user_id = coalesce(?, user_id), phone = coalesce(?, phone) WHERE id = ?").run(userId, phone, existing.id);
      return byId(existing.id);
    });
  }

  return {
    findOrCreateContact,
    contact: byId,

    updateContact(id, changes) {
      const entries = Object.entries(changes);
      const columns = entries.map(([field]) => {
        if (!FIELDS[field]) throw new Error(`Unknown contact field: ${field}`);
        return `${FIELDS[field]} = ?`;
      });
      db.prepare(`UPDATE contacts SET ${columns.join(", ")} WHERE id = ?`).run(
        ...entries.map(([field, value]) => (FLAGS.has(field) ? Number(value) : value)),
        id,
      );
    },

    /** Returns false if WhatsApp already delivered this message. */
    addMessage({ contactId, whatsappId = null, author, type = "text", body, at, waiting = false }) {
      const { changes } = db
        .prepare("INSERT OR IGNORE INTO messages (whatsapp_id, contact_id, author, type, body, at, waiting) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(whatsappId, contactId, author, type, body, at, Number(waiting));
      return Number(changes) === 1;
    },

    waitingMessages: (contactId) =>
      db.prepare("SELECT id, whatsapp_id AS whatsappId, type, body, at FROM messages WHERE contact_id = ? AND waiting = 1 ORDER BY id").all(contactId),

    contactsWaiting: () => db.prepare("SELECT DISTINCT contact_id AS id FROM messages WHERE waiting = 1").all().map(({ id }) => id),

    markHandled(messageIds) {
      const update = db.prepare("UPDATE messages SET waiting = 0 WHERE id = ?");
      transaction(() => messageIds.forEach((id) => update.run(id)));
    },

    history: (contactId, limit = 30) =>
      db
        .prepare("SELECT author, type, body, at FROM messages WHERE contact_id = ? ORDER BY id DESC LIMIT ?")
        .all(contactId, limit)
        .reverse(),

    repliesSince: (contactId, since) =>
      Number(db.prepare("SELECT count(*) AS total FROM messages WHERE contact_id = ? AND author = 'assistant' AND at >= ?").get(contactId, since).total),

    addBooking({ contactId, name, service, day, time, at }) {
      db.prepare("INSERT INTO bookings (contact_id, name, service, day, time, at) VALUES (?, ?, ?, ?, ?, ?)").run(contactId, name, service, day, time, at);
    },

    bookings: () =>
      db
        .prepare("SELECT b.name, b.service, b.day, b.time, b.at, c.phone, c.profile_name AS profileName FROM bookings b JOIN contacts c ON c.id = b.contact_id ORDER BY b.id DESC")
        .all(),

    /**
     * Remembers a message to or from the alert phone, and which client it was
     * about. Returns false if WhatsApp already delivered it.
     */
    addStaffMessage({ whatsappId, contactId = null, fromStaff, at }) {
      const { changes } = db
        .prepare("INSERT OR IGNORE INTO staff_messages (whatsapp_id, contact_id, from_staff, at) VALUES (?, ?, ?, ?)")
        .run(whatsappId, contactId, Number(fromStaff), at);
      return Number(changes) === 1;
    },

    clientBehind: (whatsappId) =>
      toContact(db.prepare("SELECT c.* FROM staff_messages s JOIN contacts c ON c.id = s.contact_id WHERE s.whatsapp_id = ?").get(whatsappId ?? "")),

    staffLastWrote: () => db.prepare("SELECT max(at) AS at FROM staff_messages WHERE from_staff = 1").get().at ?? 0,

    /** Clients who were interested, went quiet, and may get a follow-up. */
    followUpCandidates: (lastInAfter) =>
      db
        .prepare("SELECT * FROM contacts WHERE follow_up = 1 AND booked = 0 AND opted_out = 0 AND last_in >= ?")
        .all(lastInAfter)
        .map(toContact),

    deleteOlderThan(cutoff) {
      transaction(() => {
        db.prepare("DELETE FROM messages WHERE at < ?").run(cutoff);
        db.prepare("DELETE FROM bookings WHERE at < ?").run(cutoff);
        db.prepare("DELETE FROM staff_messages WHERE at < ?").run(cutoff);
        // Someone who opted out stays on record, so we keep that promise.
        db.prepare("DELETE FROM contacts WHERE opted_out = 0 AND id NOT IN (SELECT contact_id FROM messages) AND id NOT IN (SELECT contact_id FROM bookings)").run();
      });
    },

    /** Deletes one client completely. Returns how many were found. */
    forget(phoneOrUserId) {
      const { changes } = db.prepare("DELETE FROM contacts WHERE phone = ? OR user_id = ?").run(phoneOrUserId, phoneOrUserId);
      return Number(changes);
    },

    close: () => db.close(),
  };
}
