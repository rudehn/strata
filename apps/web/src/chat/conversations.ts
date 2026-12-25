// The conversations kept in this browser, one record for each model in IndexedDB, and the hold that lets only one tab at
// a time send or accept.
import type { Failure } from "@strata/agent/client";
import type { Proposal } from "@strata/core";
import { randomId } from "../lib/randomId.ts";
import type { News } from "./news.ts";

/** "no-server" where Strata itself was not reached, as against the language model, which a Failure is about. */
export type Broken = "stopped" | "cut-off" | "no-server" | Failure;

/** What became of a proposal, kept after the message it followed. */
export interface Aftermath {
  what: "accepted" | "discarded" | "undone" | "redone" | "not-made";
  /** Why it was not made. */
  reason?: string;
}

export interface Kept {
  /** A message's `raw`, sent back exactly as it is. */
  raw: unknown;
  startedAt?: number;
  endedAt?: number;
  broken?: Broken;
  events?: Aftermath[];
}

export interface OpenProposal {
  proposal: Proposal;
  /** The answer that was making it broke off. */
  unfinished: boolean;
}

/** The latest message's answer, while it runs and once it has broken off. */
export interface Turn {
  /** Another each time an answer is asked for. */
  id: string;
  /** What stood when the message was sent. */
  before: OpenProposal | null;
  /** The answer has changed the proposal. */
  changed: boolean;
  /** The message asked for the proposal again, so the one that stood is not sent with it. */
  anew?: boolean;
  /** Not over, as far as this record knows. With nobody holding the conversation, it was cut off. */
  running: boolean;
}

export interface Conversation {
  /** Another one after "New conversation". */
  id: string;
  entries: Kept[];
  proposal: OpenProposal | null;
  /** For the next message's note. */
  news: News[];
  turn?: Turn;
  /** Who is busy with it, on a page without Web Locks. */
  lease?: { owner: string; until: number };
}

export const emptyConversation = (): Conversation => ({ id: randomId(), entries: [], proposal: null, news: [] });

const DATABASE = "strata-chat";
const STORE = "conversations";
type Stored = Conversation & { modelId: string };

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "modelId" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error!);
  });
}

/** Runs requests in one transaction, and gives what `run` gives once it is committed. */
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const committing = database.transaction(STORE, mode);
      const result = run(committing.objectStore(STORE));
      committing.oncomplete = () => resolve(result());
      committing.onabort = () => reject(committing.error ?? new DOMException("The write was given up.", "AbortError"));
    });
  } finally {
    database.close();
  }
}

function conversationOf(stored: Stored | undefined): Conversation | undefined {
  if (!stored) return undefined;
  const conversation: Conversation & { modelId?: string } = { ...stored };
  delete conversation.modelId;
  return conversation;
}

export const read = (modelId: string) =>
  transaction("readonly", (store) => {
    const request = store.get(modelId) as IDBRequest<Stored | undefined>;
    return () => conversationOf(request.result);
  });

/**
 * Changes a record in one step, so that what another tab writes is not lost. `change` is given what is there, and leaves
 * it so by giving nothing.
 */
export const update = (modelId: string, change: (stored: Conversation | undefined) => Conversation | undefined) =>
  transaction("readwrite", (store) => {
    const request = store.get(modelId) as IDBRequest<Stored | undefined>;
    request.onsuccess = () => {
      const changed = change(conversationOf(request.result));
      if (changed) store.put({ ...changed, modelId });
    };
    return () => {};
  });

export const modelIds = () =>
  transaction("readonly", (store) => {
    const request = store.getAllKeys();
    return () => request.result as string[];
  });

export const remove = (modelId: string) =>
  transaction("readwrite", (store) => {
    store.delete(modelId);
    return () => {};
  });

/** In milliseconds. A lease is renewed well before it runs out, and not over and over as an answer arrives. */
const LEASE = 10_000;
const RENEW = 3000;
const RENEW_AT_MOST_EVERY = 1000;
const POLL = 1000;

export interface Hold {
  /** Keeps a lease from running out, also for a page whose timers are slowed or have slept. */
  renew(): void;
  /** Whether it has not gone to another meanwhile, as a lease that ran out may have. */
  isOwn(): Promise<boolean>;
  release(): Promise<void>;
}

const lockName = (modelId: string) => `strata.chat.${modelId}`;
// Only a secure page has them, and one whose site data is blocked has them refuse whatever is asked. Then the lease does.
const locks = () => (navigator as Partial<Navigator>).locks;

const live = (lease: Conversation["lease"], owner: string) => !!lease && lease.owner !== owner && lease.until > Date.now();

/** Rejects when the locks are refused. */
async function holdLock(manager: LockManager, modelId: string): Promise<Hold | null> {
  let free = () => {};
  let held: Promise<unknown> = Promise.resolve();
  const granted = await new Promise<boolean>((resolve, reject) => {
    held = manager.request(lockName(modelId), { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<void>((release) => (free = release)) : undefined;
    });
    held.catch(reject);
  });
  if (!granted) return null;
  return {
    renew() {},
    isOwn: () => Promise.resolve(true),
    async release() {
      free();
      await held;
    },
  };
}

async function holdLease(modelId: string, owner: string): Promise<Hold | null> {
  const lease = () => ({ owner, until: Date.now() + LEASE });
  let taken = false;
  try {
    await update(modelId, (stored) => {
      if (live(stored?.lease, owner)) return undefined;
      taken = true;
      return { ...(stored ?? emptyConversation()), lease: lease() };
    });
  } catch {
    // Without storage there is nothing that another tab could share, or take twice.
    return { renew() {}, isOwn: () => Promise.resolve(true), release: () => Promise.resolve() };
  }
  if (!taken) return null;
  let renewed = Date.now();
  const renew = () => {
    if (Date.now() - renewed < RENEW_AT_MOST_EVERY) return;
    renewed = Date.now();
    // A renewal that cannot be written is left to run out.
    void update(modelId, (stored) => (stored?.lease?.owner === owner ? { ...stored, lease: lease() } : undefined)).catch(
      () => {},
    );
  };
  const renewing = setInterval(renew, RENEW);
  return {
    renew,
    isOwn: () =>
      read(modelId).then(
        (stored) => stored?.lease?.owner === owner,
        () => true,
      ),
    async release() {
      clearInterval(renewing);
      await update(modelId, (stored) => {
        if (stored?.lease?.owner !== owner) return undefined;
        const rest = { ...stored };
        delete rest.lease;
        return rest;
      }).catch(() => {});
    },
  };
}

/**
 * Takes the model's conversation for one sender or acceptor, or gives null when another has it.
 * @param owner tells this tab's lease from another's.
 */
export async function claim(modelId: string, owner: string): Promise<Hold | null> {
  const manager = locks();
  if (manager) {
    const hold = await holdLock(manager, modelId).catch(() => undefined);
    if (hold !== undefined) return hold;
  }
  return holdLease(modelId, owner);
}

/** Whether another has it now. */
export async function isHeld(modelId: string, owner: string): Promise<boolean> {
  const answer = await locks()
    ?.query()
    .catch(() => undefined);
  if (answer) return (answer.held ?? []).some(({ name }) => name === lockName(modelId));
  return live((await read(modelId).catch(() => undefined))?.lease, owner);
}

/** Resolves once whoever has it has let go, or died. */
export async function freed(modelId: string, owner: string): Promise<void> {
  const locked = await locks()
    ?.request(lockName(modelId), () => true)
    .catch(() => false);
  if (locked) return;
  do await new Promise((resolve) => setTimeout(resolve, POLL));
  while (await isHeld(modelId, owner));
}
