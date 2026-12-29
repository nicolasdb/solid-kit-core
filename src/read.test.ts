import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createReader, type ReaderOptions } from "./read";

const mockFetch = vi.fn();
const { readTurtle, forgetReads } = createReader({ fetch: mockFetch });

const URL_A = "https://pod.example/hs/config.ttl";
const ok = (body: string, etag: string | null = '"v1"') =>
  new Response(body, { status: 200, headers: etag ? { ETag: etag, "Content-Type": "text/turtle" } : {} });
const notModified = (headers: Record<string, string> = {}) => new Response(null, { status: 304, headers });
const sent = (call: number) => (mockFetch.mock.calls[call][1] as RequestInit).headers as Record<string, string>;

/** Makes the next request wait until the test answers or fails it. */
function holdNext() {
  let answer!: (res: Response) => void;
  let fail!: (err: Error) => void;
  mockFetch.mockReturnValueOnce(
    new Promise<Response>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    })
  );
  return { answer, fail };
}

beforeEach(() => {
  mockFetch.mockReset();
  forgetReads();
});

describe("readTurtle — revalidated, never served without asking", () => {
  it("asks with the kept ETag and hands back the kept body on 304", async () => {
    mockFetch.mockResolvedValueOnce(ok("<#a> <#b> <#c>.")).mockResolvedValueOnce(notModified());
    await readTurtle(URL_A);
    const again = await readTurtle(URL_A);

    expect(sent(0)["If-None-Match"]).toBeUndefined();
    expect(sent(1)["If-None-Match"]).toBe('"v1"');
    expect(again.status).toBe(200);
    expect(again.headers.get("etag")).toBe('"v1"');
    expect(await again.text()).toBe("<#a> <#b> <#c>.");
  });

  it("takes the new body and ETag when the document changed", async () => {
    mockFetch
      .mockResolvedValueOnce(ok("old", '"v1"'))
      .mockResolvedValueOnce(ok("new", '"v2"'))
      .mockResolvedValueOnce(notModified());
    await readTurtle(URL_A);
    expect(await (await readTurtle(URL_A)).text()).toBe("new");
    expect(await (await readTurtle(URL_A)).text()).toBe("new");
    expect(sent(2)["If-None-Match"]).toBe('"v2"');
  });

  it("forgets a document that is gone or refused, and asks plainly next time", async () => {
    mockFetch
      .mockResolvedValueOnce(ok("x"))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(ok("y"));
    await readTurtle(URL_A);
    expect((await readTurtle(URL_A)).status).toBe(403);
    await readTurtle(URL_A);
    expect(sent(2)["If-None-Match"]).toBeUndefined();
  });

  it("keeps nothing without an ETag, and nothing after sign-out", async () => {
    mockFetch.mockResolvedValueOnce(ok("x", null)).mockResolvedValueOnce(ok("x")).mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    await readTurtle(URL_A);
    expect(sent(1)["If-None-Match"]).toBeUndefined();
    forgetReads();
    await readTurtle(URL_A);
    expect(sent(2)["If-None-Match"]).toBeUndefined();
  });

  it("asks again without If-None-Match when a provider refuses the header", async () => {
    mockFetch
      .mockResolvedValueOnce(ok("x"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect(await (await readTurtle(URL_A)).text()).toBe("x");
    expect(sent(2)["If-None-Match"]).toBeUndefined();
  });

  it("never lets the browser answer from its own cache", async () => {
    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect((mockFetch.mock.calls[0][1] as RequestInit).cache).toBe("no-store");
  });
});

describe("createReader", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("throws without a fetch, and never calls the global one", () => {
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    expect(() => createReader(undefined as unknown as ReaderOptions)).toThrow("fetch is required");
    expect(() => createReader({} as ReaderOptions)).toThrow("fetch is required");
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("shares nothing between two readers", async () => {
    const other = createReader({ fetch: mockFetch });
    mockFetch.mockImplementation(async () => ok("x"));

    await readTurtle(URL_A);
    await other.readTurtle(URL_A);
    expect(sent(1)["If-None-Match"]).toBeUndefined();

    forgetReads();
    await other.readTurtle(URL_A);
    expect(sent(2)["If-None-Match"]).toBe('"v1"');
  });
});

describe("forgetReads — nothing is kept from a read that began before it", () => {
  it("when that read ends in a 200", async () => {
    const held = holdNext();
    const reading = readTurtle(URL_A);
    forgetReads();
    held.answer(ok("x"));
    expect(await (await reading).text()).toBe("x");

    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect(sent(1)["If-None-Match"]).toBeUndefined();
  });

  it("when the answer had come but its body was still loading", async () => {
    let finish!: () => void;
    const body = new ReadableStream({
      start(controller) {
        finish = () => {
          controller.enqueue(new TextEncoder().encode("x"));
          controller.close();
        };
      },
    });
    mockFetch.mockResolvedValueOnce(new Response(body, { status: 200, headers: { ETag: '"v1"' } }));
    const reading = readTurtle(URL_A);
    await new Promise((resolve) => setTimeout(resolve)); // now waiting for the body
    forgetReads();
    finish();
    expect(await (await reading).text()).toBe("x");

    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect(sent(1)["If-None-Match"]).toBeUndefined();
  });

  it("when that read ends in a 304", async () => {
    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    const held = holdNext();
    const reading = readTurtle(URL_A);
    forgetReads();
    held.answer(notModified());
    const res = await reading;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("x");

    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect(sent(2)["If-None-Match"]).toBeUndefined();
  });

  it("when that read ends in the second, plain request", async () => {
    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    const refused = holdNext();
    const plain = holdNext();
    const reading = readTurtle(URL_A);
    refused.fail(new TypeError("Failed to fetch"));
    await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(3));
    forgetReads();
    plain.answer(ok("x"));
    expect(await (await reading).text()).toBe("x");

    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect(sent(3)["If-None-Match"]).toBeUndefined();
  });

  it("when forgetReads runs before the first request fails", async () => {
    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    const refused = holdNext();
    const reading = readTurtle(URL_A);
    forgetReads();
    mockFetch.mockResolvedValueOnce(ok("x"));
    refused.fail(new TypeError("Failed to fetch"));
    expect(await (await reading).text()).toBe("x");

    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    expect(sent(3)["If-None-Match"]).toBeUndefined();
  });

  it("and it does not replace what a newer read kept", async () => {
    const old = holdNext();
    const oldReading = readTurtle(URL_A);
    forgetReads();
    mockFetch.mockResolvedValueOnce(ok("new", '"v2"'));
    await readTurtle(URL_A);
    old.answer(ok("old", '"v1"'));
    expect(await (await oldReading).text()).toBe("old");

    mockFetch.mockResolvedValueOnce(notModified());
    expect(await (await readTurtle(URL_A)).text()).toBe("new");
    expect(sent(2)["If-None-Match"]).toBe('"v2"');
  });
});

describe("a 304 brings current headers", () => {
  it("replaces a kept header and keeps the new one for next time", async () => {
    mockFetch
      .mockResolvedValueOnce(
        new Response("x", {
          status: 200,
          headers: { ETag: '"v1"', "Content-Type": "text/turtle", "WAC-Allow": 'user="read write"', Link: "<a>" },
        })
      )
      .mockResolvedValueOnce(notModified({ "WAC-Allow": 'user="read"' }))
      .mockResolvedValueOnce(notModified());
    await readTurtle(URL_A);

    for (let read = 0; read < 2; read++) {
      const res = await readTurtle(URL_A);
      expect(res.headers.get("wac-allow")).toBe('user="read"');
      expect(res.headers.get("link")).toBe("<a>");
      expect(res.headers.get("content-type")).toBe("text/turtle");
      expect(await res.text()).toBe("x");
    }
  });

  it("never replaces the headers that describe the kept body", async () => {
    const describing = {
      "content-type": "text/turtle",
      "content-length": "1",
      "content-encoding": "identity",
      "content-range": "bytes 0-0/1",
      "transfer-encoding": "chunked",
      etag: '"v1"',
    };
    mockFetch
      .mockResolvedValueOnce(new Response("x", { status: 200, headers: describing }))
      .mockResolvedValueOnce(
        notModified({
          "content-type": "text/html",
          "content-length": "0",
          "content-encoding": "gzip",
          "content-range": "bytes 0-9/10",
          "transfer-encoding": "gzip",
          etag: '"other"',
        })
      )
      .mockResolvedValueOnce(notModified());
    await readTurtle(URL_A);
    const res = await readTurtle(URL_A);
    for (const [name, value] of Object.entries(describing)) expect(res.headers.get(name)).toBe(value);

    await readTurtle(URL_A);
    expect(sent(2)["If-None-Match"]).toBe('"v1"');
  });
});

describe("folders are never kept", () => {
  it.each([
    "https://pod.example/hs/",
    "https://pod.example/hs/?x",
    "https://pod.example/hs/#y",
    "https://pod.example/hs/?x=a.ttl#y",
    "https://pod.example",
  ])("downloads %s in full every time, and hands back the server's own response", async (folder) => {
    const first = ok("old list");
    const second = ok("new list");
    mockFetch.mockResolvedValueOnce(first).mockResolvedValueOnce(second);

    expect(await readTurtle(folder)).toBe(first);
    expect(await readTurtle(folder)).toBe(second);
    for (const call of [0, 1]) {
      expect(sent(call)).toEqual({ Accept: "text/turtle" });
      expect((mockFetch.mock.calls[call][1] as RequestInit).cache).toBe("no-store");
    }
  });

  it.each(["https://pod.example/a.ttl?in=/hs/", "https://pod.example/a.ttl#/hs/"])(
    "keeps %s, a document whose path does not end in a slash",
    async (url) => {
      mockFetch.mockResolvedValueOnce(ok("x")).mockResolvedValueOnce(notModified());
      await readTurtle(url);
      expect(await (await readTurtle(url)).text()).toBe("x");
      expect(sent(1)["If-None-Match"]).toBe('"v1"');
    }
  );
});

describe("at most 500 documents", () => {
  const doc = (n: number) => `https://pod.example/${n}.ttl`;
  const lastSent = () => sent(mockFetch.mock.calls.length - 1);
  const answerAll = () =>
    mockFetch.mockImplementation(async (_url: string, init: RequestInit) =>
      "If-None-Match" in (init.headers as Record<string, string>) ? notModified() : ok("x")
    );

  it("forgets the least recently used first", async () => {
    answerAll();
    for (let n = 1; n <= 500; n++) await readTurtle(doc(n));
    await readTurtle(doc(1));
    expect(lastSent()["If-None-Match"]).toBe('"v1"'); // 500 fit
    await readTurtle(doc(501));

    await readTurtle(doc(1));
    expect(lastSent()["If-None-Match"]).toBe('"v1"');
    await readTurtle(doc(3));
    expect(lastSent()["If-None-Match"]).toBe('"v1"');
    await readTurtle(doc(2));
    expect(lastSent()["If-None-Match"]).toBeUndefined();
  });

  it("holds when a copy pushed out during a read comes back with its 304", async () => {
    answerAll();
    await readTurtle(doc(1));
    const held = holdNext();
    const reading = readTurtle(doc(1));
    for (let n = 2; n <= 501; n++) await readTurtle(doc(n));
    held.answer(notModified());
    await reading;

    await readTurtle(doc(2)); // made room for 1
    expect(lastSent()["If-None-Match"]).toBeUndefined();
  });
});

describe("answers that are not a copy", () => {
  it.each([401, 403, 404, 500])("returns a %i as it came, and asks plainly next time", async (status) => {
    const refusal = new Response("no", { status, headers: { ETag: '"error"' } });
    mockFetch.mockResolvedValueOnce(ok("x")).mockResolvedValueOnce(refusal).mockResolvedValueOnce(ok("y"));
    await readTurtle(URL_A);
    expect(await readTurtle(URL_A)).toBe(refusal);
    await readTurtle(URL_A);
    expect(sent(2)["If-None-Match"]).toBeUndefined();
  });

  it("keeps an empty successful answer too", async () => {
    mockFetch
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: { ETag: '"empty"' } }))
      .mockResolvedValueOnce(notModified());
    expect((await readTurtle(URL_A)).status).toBe(204);
    const again = await readTurtle(URL_A);
    expect(sent(1)["If-None-Match"]).toBe('"empty"');
    expect(await again.text()).toBe("");
  });

  it("lets the error through after one request when there is no copy", async () => {
    const offline = new TypeError("Failed to fetch");
    mockFetch.mockRejectedValue(offline);
    await expect(readTurtle(URL_A)).rejects.toBe(offline);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("lets the error through after two requests when there was a copy", async () => {
    const offline = new TypeError("Failed to fetch");
    mockFetch.mockResolvedValueOnce(ok("x")).mockRejectedValueOnce(new TypeError("first")).mockRejectedValueOnce(offline);
    await readTurtle(URL_A);
    await expect(readTurtle(URL_A)).rejects.toBe(offline);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("sends the second request plainly even if another read kept a copy meanwhile", async () => {
    mockFetch.mockResolvedValueOnce(ok("x"));
    await readTurtle(URL_A);
    const refused = holdNext();
    const reading = readTurtle(URL_A);
    mockFetch.mockResolvedValueOnce(ok("y", '"v2"'));
    await readTurtle(URL_A);
    mockFetch.mockResolvedValueOnce(ok("y", '"v2"'));
    refused.fail(new TypeError("Failed to fetch"));
    await reading;
    expect(sent(3)["If-None-Match"]).toBeUndefined();
  });
});
