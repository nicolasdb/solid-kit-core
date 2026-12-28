/**
 * Conditional (optimistic-concurrency) reads and writes for a single document.
 *
 * Use this when something OTHER than this app can write the same resource: an
 * ingestion pipeline, a second tab, a collaborator. If the app is the only
 * writer, plain `solid-client` calls are simpler and enough.
 *
 * Three invariants. Break one and the failure is silent data loss, not an
 * error:
 *
 * 1. NEVER CACHE THE DOCUMENT ACROSS EDITS. Read it again for every write. A
 *    concurrent writer landing between two of the app's edits would otherwise
 *    be erased by a stale copy that never saw their change.
 *
 * 2. NEVER SEND HALF AN EDIT. The whole edit is one string transformation,
 *    sent as one PUT.
 *
 * 3. NO ETAG, NO SAVE. Without a version to compare, the server cannot refuse
 *    a write that would erase someone else's change, so nothing is sent. Only
 *    an explicit `overwrite: true` lifts this, one call at a time.
 *
 * Reads go through the app's fetch rather than solid-client's `getFile` because
 * the ETag has to come back with the body to be usable as the `If-Match` on the
 * way out. `cache: "no-store"` keeps the browser from serving a stale ETag.
 */

/** A request that failed or was refused, with a machine-readable code. */
export interface ConditionalError extends Error {
  /** The HTTP status; absent when no answer from the server caused the error (`no-etag`, `not-found`). */
  status?: number;
  code?: "conflict" | "not-found" | "read-failed" | "write-failed" | "no-etag";
}

export interface DocumentSnapshot {
  text: string;
  /** `null` when the server sent no ETag: saving is then refused, unless the app asks to overwrite. */
  etag: string | null;
}

export interface WriteOptions {
  /**
   * Without an ETag, write anyway, replacing whatever is there now. Ignored
   * when there is an ETag: `If-Match` is then always sent.
   */
  overwrite?: boolean;
}

export interface ConditionalOptions {
  /** The app's authenticated fetch (`authFetch` from `createAuth`). Required. */
  fetch: typeof globalThis.fetch;
}

export interface Conditional {
  /** Reads a document as text, keeping its ETag for a later conditional write. */
  readWithEtag(url: string): Promise<DocumentSnapshot>;
  /**
   * Writes the document back, but only if it has not changed since `etag`.
   *
   * Without an ETag (null, empty or `*`, which means "any version") it throws
   * `no-etag` and sends nothing, unless `overwrite: true` is given.
   */
  writeIfMatch(
    url: string,
    text: string,
    etag: string | null,
    contentType?: string,
    options?: WriteOptions
  ): Promise<void>;
  /**
   * Read → transform → write, retrying once if the document moved underneath us.
   *
   * `transform` receives the current text and returns the new text, or `null` to
   * abort (the thing being edited is no longer in the document). It must be pure
   * and repeatable: on a 412 it is called again against the newer text.
   *
   * Exactly one retry. A second 412 means something is actively contending for
   * this document, and retrying harder would just take longer to lose: that is
   * reported as a conflict for the app to surface.
   *
   * Without an ETag it throws `no-etag` and writes nothing, on the retry too.
   */
  updateDocument(
    url: string,
    transform: (current: string) => string | null,
    contentType?: string
  ): Promise<void>;
}

function fail(
  message: string,
  code: ConditionalError["code"],
  status?: number
): ConditionalError {
  const err = new Error(message) as ConditionalError;
  err.code = code;
  if (status !== undefined) err.status = status;
  return err;
}

export function createConditional(options: ConditionalOptions): Conditional {
  // Never the global fetch instead: it would send requests without the
  // person's session.
  if (!options?.fetch) throw new Error("createConditional: fetch is required (the app's authenticated fetch).");
  const appFetch = options.fetch;

  async function readWithEtag(url: string): Promise<DocumentSnapshot> {
    const res = await appFetch(url, { cache: "no-store" });
    if (!res.ok) {
      throw fail(`Could not read ${url} (${res.status}).`, "read-failed", res.status);
    }
    return { text: await res.text(), etag: res.headers.get("ETag") };
  }

  async function writeIfMatch(
    url: string,
    text: string,
    etag: string | null,
    contentType = "text/turtle",
    { overwrite }: WriteOptions = {}
  ): Promise<void> {
    const headers: Record<string, string> = { "Content-Type": contentType };
    // Trimmed for the test only: fetch strips spaces from a header value, so a
    // blank ETag would go out as an empty If-Match. `*` is no version tag
    // either: `If-Match: *` accepts any version, an overwrite nobody asked for.
    const tag = etag?.trim();
    if (etag && tag && tag !== "*") {
      headers["If-Match"] = etag;
    } else if (overwrite !== true) {
      throw fail(
        `${url} was not saved: there is no version tag (ETag) from the server for it, ` +
          `so there is no way to tell whether someone else changed it in the meantime, ` +
          `and saving could erase their changes.`,
        "no-etag"
      );
    }

    const res = await appFetch(url, { method: "PUT", headers, body: text });
    if (!res.ok) {
      throw fail(`Could not write ${url} (${res.status}).`, "write-failed", res.status);
    }
  }

  async function updateDocument(
    url: string,
    transform: (current: string) => string | null,
    contentType = "text/turtle"
  ): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { text, etag } = await readWithEtag(url);

      const next = transform(text);
      if (next === null) {
        throw fail(`The target of this edit is no longer in ${url}.`, "not-found");
      }

      try {
        // Refuses by itself when this read brought no ETag, first try or retry.
        await writeIfMatch(url, next, etag, contentType);
        return;
      } catch (err) {
        const status = (err as ConditionalError).status;
        if (status !== 412) throw err;
        if (attempt === 1) {
          throw fail(
            `${url} keeps changing under us — the edit was not applied.`,
            "conflict",
            412
          );
        }
        // First 412: re-read and re-apply against whatever is there now.
      }
    }

    // Unreachable while the guard above is intact — and that is the point. If a
    // future edit lets the loop fall through, resolving here would report success
    // for a write that never happened, which is the exact failure this whole file
    // exists to prevent. Fail loudly instead.
    throw fail(
      `Gave up updating ${url} without writing.`,
      "conflict",
      412
    );
  }

  return { readWithEtag, writeIfMatch, updateDocument };
}
