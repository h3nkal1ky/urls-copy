const trackingKeys = new Set([
  "fbclid", "gclid", "dclid", "msclkid", "igshid", "mc_cid", "mc_eid",
]);
const signatureKeys = new Set(["x-amz-signature", "x-goog-signature", "signature", "sig"]);
const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/u;

function canonicalYouTube(url, authority, rawPath, rawQuery) {
  const hostAndPort = authority.toLowerCase();
  const defaultPort = url.protocol === "http:" ? ":80" : ":443";
  if (!youtubeHosts.has(url.hostname) ||
      (hostAndPort !== url.hostname && hostAndPort !== url.hostname + defaultPort)) {
    return null;
  }

  let id;
  if (url.hostname === "youtu.be") {
    id = /^\/([^/]+)$/u.exec(rawPath)?.[1];
  } else if (rawPath === "/watch") {
    const ids = new URLSearchParams(`?${rawQuery}`).getAll("v");
    if (ids.length === 1) id = ids[0];
  } else {
    id = /^\/shorts\/([^/]+)$/u.exec(rawPath)?.[1];
  }

  if (!id || !videoIdPattern.test(id)) return null;
  return `https://www.youtube.com/watch?v=${id}`;
}

export function normalizeURL(raw) {
  if (typeof raw !== "string" || /[\s\u0000-\u001f\u007f]/u.test(raw)) return null;
  const origin = /^https?:\/\/([^/?#\\]+)/iu.exec(raw);
  if (!origin || origin[1].includes("@")) return null;

  // WHATWG URL validates the input. The original strings retain the user's escaping.
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (!parsed.hostname || parsed.username || parsed.password) return null;

  const hashIndex = raw.indexOf("#");
  const beforeHash = hashIndex === -1 ? raw : raw.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? "" : raw.slice(hashIndex);
  const queryIndex = beforeHash.indexOf("?");
  const base = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const rawPath = base.slice(origin[0].length);
  if (rawPath.includes("\\")) return null;

  const rawQuery = queryIndex === -1 ? "" : beforeHash.slice(queryIndex + 1);
  const kept = [];
  let changed = false;
  for (const part of rawQuery.split("&")) {
    const equals = part.indexOf("=");
    const encodedKey = equals === -1 ? part : part.slice(0, equals);
    // Decode the key for comparison only, preserving original escapes and duplicates.
    const key = new URLSearchParams(`?${encodedKey}=`).keys().next().value.toLowerCase();
    if (signatureKeys.has(key)) return raw;
    if (key.startsWith("utm_") || trackingKeys.has(key)) {
      changed = true;
    } else {
      kept.push(part);
    }
  }

  const canonical = canonicalYouTube(parsed, origin[1], rawPath, rawQuery);
  if (canonical) return canonical;
  if (!changed) return raw;
  const query = kept.some(Boolean) ? `?${kept.join("&")}` : "";
  return base + query + fragment;
}
