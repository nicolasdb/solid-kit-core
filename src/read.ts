/**
 * Turtle reads for display, revalidated instead of downloaded again.
 *
 * Each document read keeps its ETag, body and headers in memory. The next read
 * of the same address asks the server with `If-None-Match`; a 304 hands back
 * the kept body with the server's current headers. The server is asked every
 * time and decides whether the copy still holds: this saves the download, not
 * the round trip, and a read on someone else's pod still reaches their access
 * log.
 *
 * Folders are never kept. A server can answer 304 for a folder whose files
 * were edited, and the list would then show old dates and sizes.
 *
 * Only for showing things. A write reads its base through `conditional.ts`,
 * which never keeps a copy (its invariant 1). Memory only, never browser
 * storage: pod data must not outlive the session. The app calls
 * `forgetReads()` when the session ends; nothing here does it by itself.
 */

export interface ReaderOptions {
  /** The app's authenticated fetch (`authFetch` from `createAuth`). Required. */
  fetch: typeof globalThis.fetch;
}

export interface Reader {
  /**
   * Reads a document or a folder as Turtle, to show it. Asks the server every
   * time; a document that has not changed is not downloaded again.
   */
  readTurtle(url: string): Promise<Response>;
  /**
   * Drops every kept copy. A read still under way answers its caller, but
   * nothing of it is kept.
   */
  forgetReads(): void;
}

interface Kept {
  etag: string;
  body: string;
  headers: Headers;
}

/** Enough for every document of a busy home screen; the oldest go first. */
const LIMIT = 500;

/** These describe the kept body, so a 304 (which has none) never changes them. */
const BODY_HEADERS = new Set([
  "content-type",
  "content-length",
  "content-encoding",
  "content-range",
  "transfer-encoding",
  "etag",
]);

/** By the path alone: a query or fragment may end in "/" too. */
function isFolder(url: string): boolean {
  try {
    // The base only lets a relative address through.
    return new URL(url, "http://localhost/").pathname.endsWith("/");
  } catch {
    return false; // not an address: the app's fetch reports it
  }
}

function withCurrentHeaders(before: Kept, current: Headers): Kept {
  const headers = new Headers(before.headers);
  current.forEach((value, name) => {
    if (!BODY_HEADERS.has(name)) headers.set(name, value);
  });
  return { ...before, headers };
}

export function createReader(options: ReaderOptions): Reader {
  // Never the global fetch instead: it would send requests without the
  // person's session.
  if (!options?.fetch) throw new Error("createReader: fetch is required (the app's authenticated fetch).");
  const appFetch = options.fetch;

  let kept = new Map<string, Kept>();

  function ask(url: string, etag?: string): Promise<Response> {
    const headers: Record<string, string> = { Accept: "text/turtle" };
    if (etag) headers["If-None-Match"] = etag;
    // no-store: the browser neither answers from its own cache nor hides the 304.
    return appFetch(url, { headers, cache: "no-store" });
  }

  async function readTurtle(url: string): Promise<Response> {
    if (isFolder(url)) return ask(url);

    // This read's own hold on the copies: forgetReads() puts a new map in
    // place, so whatever an older read still stores goes nowhere.
    const copies = kept;
    const keep = (copy: Kept) => {
      copies.delete(url); // re-inserted last: most recently used
      copies.set(url, copy);
      if (copies.size > LIMIT) copies.delete(copies.keys().next().value!);
    };

    let before = copies.get(url);
    let res: Response;
    try {
      res = await ask(url, before?.etag);
    } catch (err) {
      // A provider whose CORS refuses If-None-Match fails the request outright:
      // ask once more the plain way, so a kept copy can only save time.
      if (!before) throw err;
      copies.delete(url);
      before = undefined;
      res = await ask(url);
    }

    if (res.status === 304 && before) {
      const current = withCurrentHeaders(before, res.headers);
      keep(current);
      return new Response(current.body, { status: 200, headers: current.headers });
    }
    copies.delete(url);
    const etag = res.headers.get("etag");
    if (!res.ok || !etag) return res;

    const body = await res.text();
    keep({ etag, body, headers: new Headers(res.headers) });
    // null when empty: a Response with status 204 refuses even an empty string.
    return new Response(body || null, { status: res.status, headers: res.headers });
  }

  function forgetReads(): void {
    kept = new Map(); // a new one, not clear(): see `copies` above
  }

  return { readTurtle, forgetReads };
}
