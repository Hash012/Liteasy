import assert from "node:assert/strict";
import { request as httpsRequest } from "node:https";
import { createServer } from "node:net";
import { Readable } from "node:stream";
import test from "node:test";
import {
  createPinnedLookup,
  isPublicNetworkAddress,
  SecureExternalPdfDownloader
} from "./secureExternalPdfDownloader.mjs";

const config = { contactEmail: "research@example.test", maximumBytes: 1024, timeoutMs: 1000 };

function response(status, headers, bytes = []) {
  return { body: Readable.from(bytes), headers, status };
}

test("classifies public and non-public network destinations", () => {
  assert.equal(isPublicNetworkAddress("8.8.8.8"), true);
  assert.equal(isPublicNetworkAddress("10.0.0.1"), false);
  assert.equal(isPublicNetworkAddress("169.254.169.254"), false);
  assert.equal(isPublicNetworkAddress("2001:4860:4860::8888"), true);
  assert.equal(isPublicNetworkAddress("2001:db8::1"), false);
  assert.equal(isPublicNetworkAddress("::ffff:127.0.0.1"), false);
});

test("pins a public DNS result and validates MIME, header, length, and hash", async () => {
  const calls = [];
  const downloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async () => ({ address: "8.8.8.8", family: 4 }),
    request: async (url, address) => {
      calls.push({ address, url: String(url) });
      return response(200, { "content-type": "application/pdf" }, [Buffer.from("%PDF-valid")]);
    }
  });
  const result = await downloader.download("https://papers.example/document.pdf");
  assert.equal(result.bytes.toString(), "%PDF-valid");
  assert.match(result.contentHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(calls[0].address, { address: "8.8.8.8", family: 4 });
});

test("rejects private DNS answers and redirects before fetching their bodies", async () => {
  let requested = 0;
  const privateDownloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async () => ({ address: "127.0.0.1", family: 4 }),
    request: async () => { requested += 1; }
  });
  await assert.rejects(() => privateDownloader.download("https://papers.example/document.pdf"), /external_pdf_network_forbidden/);
  assert.equal(requested, 0);

  const redirectDownloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async (hostname) => hostname === "papers.example"
      ? { address: "8.8.8.8", family: 4 }
      : { address: "10.0.0.1", family: 4 },
    request: async () => response(302, { location: "https://internal.example/metadata" })
  });
  await assert.rejects(() => redirectDownloader.download("https://papers.example/document.pdf"), /external_pdf_network_forbidden/);
});

test("rejects a non-PDF body even when the upstream declares PDF", async () => {
  const downloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async () => ({ address: "8.8.8.8", family: 4 }),
    request: async () => response(200, { "content-type": "application/pdf" }, [Buffer.from("<html>login</html>")])
  });
  await assert.rejects(() => downloader.download("https://papers.example/document.pdf"), /external_pdf_header_invalid/);
});

test("supports both all-records and single-record lookup callbacks for Node 20+ https requests", async () => {
  const lookup = createPinnedLookup({ address: "8.8.8.8", family: 4 });
  const allResult = await new Promise((resolve, reject) => {
    lookup("papers.example", { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses));
  });
  assert.deepEqual(allResult, [{ address: "8.8.8.8", family: 4 }]);

  const singleResult = await new Promise((resolve, reject) => {
    lookup("papers.example", { all: false }, (error, address, family) => error ? reject(error) : resolve({ address, family }));
  });
  assert.deepEqual(singleResult, { address: "8.8.8.8", family: 4 });

  const twoArgResult = await new Promise((resolve, reject) => {
    lookup("papers.example", (error, address, family) => error ? reject(error) : resolve({ address, family }));
  });
  assert.deepEqual(twoArgResult, { address: "8.8.8.8", family: 4 });

  let accepted = false;
  const server = createServer((socket) => {
    accepted = true;
    socket.destroy();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const error = await new Promise((resolve) => {
      const req = httpsRequest(`https://papers.example:${port}/document.pdf`, {
        lookup: createPinnedLookup({ address: "127.0.0.1", family: 4 })
      });
      req.once("error", resolve);
      req.end();
    });
    assert.notEqual(error.code, "ERR_INVALID_IP_ADDRESS");
    assert.equal(accepted, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("rejects reserved, tunneled, leading-zero, and non-global IPv6 addresses", () => {
  for (const address of [
    "2001:4860:4860::8888",
    "2606:2800:220:1:248:1893:25c8:1946",
    "2a00:1450:4001:827::200e"
  ]) {
    assert.equal(isPublicNetworkAddress(address), true, address);
  }
  for (const address of [
    "2::1",
    "200::1",
    "3::1",
    "2001:0db8::1",
    "2001:0010::1",
    "2001:0020::1",
    "2001::1",
    "2001:0000::1",
    "2001:2::1",
    "2002:7f00:1::1",
    "2002:a9fe:a9fe::1",
    "3fff::1",
    "64:ff9b::127.0.0.1",
    "fd00::1",
    "fe80::1",
    "192.88.99.1",
    null,
    undefined
  ]) {
    assert.equal(isPublicNetworkAddress(address), false, String(address));
  }
});

test("rejects IPv6 literal URLs, special-purpose IPv6 DNS answers, and malformed redirects", async () => {
  let resolved = 0;
  let requested = 0;
  const literalDownloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async () => {
      resolved += 1;
      return { address: "8.8.8.8", family: 4 };
    },
    request: async () => {
      requested += 1;
      return response(200, { "content-type": "application/pdf" }, [Buffer.from("%PDF-valid")]);
    }
  });
  await assert.rejects(
    () => literalDownloader.download("https://[::1]/document.pdf"),
    { code: "external_pdf_url_invalid", status: 400 }
  );
  await assert.rejects(
    () => literalDownloader.download("https://[2001:4860:4860::8888]/document.pdf"),
    { code: "external_pdf_url_invalid", status: 400 }
  );
  assert.equal(resolved, 0);
  assert.equal(requested, 0);

  const ipv6TunnelDownloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async () => ({ address: "2002:7f00:1::1", family: 6 }),
    request: async () => { requested += 1; }
  });
  await assert.rejects(
    () => ipv6TunnelDownloader.download("https://papers.example/document.pdf"),
    { code: "external_pdf_network_forbidden", status: 403 }
  );
  assert.equal(requested, 0);

  const malformedRedirectDownloader = new SecureExternalPdfDownloader(config, {
    resolveAddress: async () => ({ address: "8.8.8.8", family: 4 }),
    request: async () => response(302, { location: "http://[::1" })
  });
  await assert.rejects(
    () => malformedRedirectDownloader.download("https://papers.example/document.pdf"),
    { code: "external_pdf_redirect_invalid", status: 502 }
  );
});
