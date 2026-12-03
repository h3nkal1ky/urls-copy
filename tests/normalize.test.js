import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeURL } from "../Extension/Resources/normalize.js";

const video = "ZR8QBAy24Is";
const canonical = `https://www.youtube.com/watch?v=${video}`;

test("removes every listed tracking key without disturbing functional query or fragment", () => {
  const tracking = "UTM_Source=1&FBCLID=2&gclid=3&dclid=4&msclkid=5&igshid=6&mc_cid=7&mc_eid=8";
  const input = `HTTP://Example.test/A%2fb?q=a%20b&${tracking}&ref=x+y&id=3&id=4&flag#Section?x=y`;
  const expected = "HTTP://Example.test/A%2fb?q=a%20b&ref=x+y&id=3&id=4&flag#Section?x=y";
  assert.equal(normalizeURL(input), expected);
  assert.equal(normalizeURL("https://example.test/?utm_x=1#tab"), "https://example.test/#tab");
  assert.equal(normalizeURL("https://example.test/?%75tm_x=1&token=keep"), "https://example.test/?token=keep");
  assert.equal(normalizeURL("https://example.test/??utm_x=keep&gclid=1"), "https://example.test/??utm_x=keep");
});

test("canonicalizes YouTube watch, short links and Shorts (T03)", () => {
  for (const raw of [
    `https://youtube.com/watch?v=${video}&utm_source=x&list=WL&t=42s#t=1`,
    `https://youtu.be/${video}?si=abc`,
    `https://m.youtube.com/shorts/${video}?start=9`,
    `http://www.youtube.com:80/watch?index=2&v=${video}`,
  ]) assert.equal(normalizeURL(raw), canonical, raw);
});

test("ignores missing, malformed, non-web URLs and credentials (T05)", () => {
  for (const raw of [
    undefined, "", "about:blank", "file:///a", "data:text/plain,x", "javascript:void(0)",
    "safari-web-extension://extension/path", "https:example.test/a", "https:///example.test/a",
    "https://", "https://[::1", "https://example.test:99999/", "https://exa mple.test",
    "https://example.test/a\nb", "https://example.test\\other", "https://u:p@example.test/",
    "https://@example.test/", "HTTPS://evil.test\\@example.test/", {},
  ]) assert.equal(normalizeURL(raw), null, String(raw));
});

test("preserves ordinary functional URLs and avoids ambiguous YouTube URLs (T06, T08)", () => {
  for (const raw of [
    "https://example.test/?id=4&q=a+b&ref=x&token=3&code=4&session=5&page=2#section",
    "https://www.youtube.com/playlist?list=WL", "https://youtube.com/@channel",
    "https://youtube.com/results?search_query=test", "https://youtube.com/watch?v=short&list=WL",
    `https://youtube.com/watch?v=${video}&v=ABCDEFGHIJKLMNOP`,
    `https://youtube.com.example.org/watch?v=${video}&list=WL`,
    `https://youtube.com:8443/watch?v=${video}&list=WL`,
    `https://youtube.com/other/../watch?v=${video}&t=5`,
  ]) assert.equal(normalizeURL(raw), raw);
});

test("leaves signed URLs byte-for-byte unchanged (T07)", () => {
  for (const key of ["X-Amz-Signature", "X-Goog-Signature", "SIGNATURE", "sig", "%73ig"]) {
    const raw = `https://youtu.be/${video}?utm_source=x&${key}=abc%2Fdef#hash`;
    assert.equal(normalizeURL(raw), raw);
  }
});
