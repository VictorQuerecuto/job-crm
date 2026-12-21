import { and, asc, eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { applicationContacts, applications, contacts, notes } from "./db/schema";
import type { Ports } from "./ports";

/** A Note on an Application's timeline. */
export interface NoteEntry {
  id: number;
  body: string;
  at: Date;
}

/** A Contact as shown in the UI. Optional fields are null when unknown. */
export interface ContactEntry {
  id: number;
  name: string;
  role: string | null;
  email: string | null;
  linkedin: string | null;
  company: string | null;
}

export interface ContactInput {
  name: string;
  role?: string | null;
  email?: string | null;
  linkedin?: string | null;
  company?: string | null;
}

const contactColumns = {
  id: contacts.id,
  name: contacts.name,
  role: contacts.role,
  email: contacts.email,
  linkedin: contacts.linkedin,
  company: contacts.company,
};

/** Blank optional fields are stored as null. */
const optional = (value: string | null | undefined) => value?.trim() || null;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" → the UTC-midnight timestamp it's stored as; throws on anything else. */
function parseFollowUpDate(date: string): Date {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!ISO_DATE.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Follow-up date must be YYYY-MM-DD, got "${date}"`);
  }
  return parsed;
}

/** The calendar day of `now` in the machine's local time zone, as "YYYY-MM-DD". */
function localDay(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Follow-up fields shown on every Application. */
export interface FollowUp {
  /** Calendar day to follow up on, "YYYY-MM-DD", or null when none is set. */
  followUpOn: string | null;
  /** True when the follow-up day is today or earlier (by the Clock). */
  followUpDue: boolean;
}

interface Deps {
  db: Db;
  ports: Ports;
  userId: string;
}

/**
 * Notes, Contacts and follow-ups: the light CRM layer on top of Applications.
 * Spread into the CRM core by createCrm; `notesFor` and friends feed getApplication.
 */
export function createNotesAndContacts({ db, ports, userId }: Deps) {
  function requireApplication(applicationId: number) {
    const row = db
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.userId, userId), eq(applications.id, applicationId)))
      .get();
    if (!row) throw new Error(`Application ${applicationId} not found`);
  }

  function requireContact(contactId: number) {
    const row = db
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.userId, userId), eq(contacts.id, contactId)))
      .get();
    if (!row) throw new Error(`Contact ${contactId} not found`);
  }

  return {
    /** Turns a stored follow-up timestamp into the fields shown on an Application. */
    followUp(stored: Date | null): FollowUp {
      if (!stored) return { followUpOn: null, followUpDue: false };
      const followUpOn = stored.toISOString().slice(0, 10);
      return { followUpOn, followUpDue: followUpOn <= localDay(ports.clock.now()) };
    },

    /** Contacts linked to an Application, by name. */
    contactsFor(applicationId: number): ContactEntry[] {
      return db
        .select(contactColumns)
        .from(applicationContacts)
        .innerJoin(contacts, eq(applicationContacts.contactId, contacts.id))
        .where(and(eq(contacts.userId, userId), eq(applicationContacts.applicationId, applicationId)))
        .orderBy(asc(contacts.name), asc(contacts.id))
        .all();
    },

    notesFor(applicationId: number): NoteEntry[] {
      return db
        .select({ id: notes.id, body: notes.body, at: notes.createdAt })
        .from(notes)
        .where(and(eq(notes.userId, userId), eq(notes.applicationId, applicationId)))
        .orderBy(asc(notes.createdAt), asc(notes.id))
        .all();
    },

    methods: {
      /** Adds a Note to an Application's timeline, stamped with the Clock time. */
      async addNote(applicationId: number, body: string): Promise<NoteEntry> {
        const text = body.trim();
        if (!text) throw new Error("A note can't be empty");
        requireApplication(applicationId);
        return db
          .insert(notes)
          .values({ userId, applicationId, body: text, createdAt: ports.clock.now() })
          .returning({ id: notes.id, body: notes.body, at: notes.createdAt })
          .get();
      },

      /** Sets (or with null, clears) the day to follow up on an Application. */
      async setFollowUp(applicationId: number, date: string | null): Promise<void> {
        const followUpOn = date === null ? null : parseFollowUpDate(date);
        requireApplication(applicationId);
        db.update(applications).set({ followUpOn }).where(eq(applications.id, applicationId)).run();
      },

      async createContact(input: ContactInput): Promise<ContactEntry> {
        const name = input.name.trim();
        if (!name) throw new Error("A contact needs a name");
        return db
          .insert(contacts)
          .values({
            userId,
            name,
            role: optional(input.role),
            email: optional(input.email),
            linkedin: optional(input.linkedin),
            company: optional(input.company),
            createdAt: ports.clock.now(),
          })
          .returning(contactColumns)
          .get();
      },

      /** Every Contact, by name. */
      async listContacts(): Promise<ContactEntry[]> {
        return db.select(contactColumns).from(contacts).where(eq(contacts.userId, userId)).orderBy(asc(contacts.name), asc(contacts.id)).all();
      },

      /** Links a Contact to an Application; linking twice is a no-op. */
      async linkContact(applicationId: number, contactId: number): Promise<void> {
        requireApplication(applicationId);
        requireContact(contactId);
        db.insert(applicationContacts).values({ applicationId, contactId }).onConflictDoNothing().run();
      },

      async unlinkContact(applicationId: number, contactId: number): Promise<void> {
        requireApplication(applicationId);
        db.delete(applicationContacts)
          .where(and(eq(applicationContacts.applicationId, applicationId), eq(applicationContacts.contactId, contactId)))
          .run();
      },
    },
  };
}
