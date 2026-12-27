// Adapts Node-style handlers (req, res) to the Netlify Functions (Request -> Response) runtime.
// Supports GET query params and POST JSON / form bodies, like Vercel did.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function withCors(headers) {
  const h = new Headers(headers || {});
  for (const [k, v] of Object.entries(CORS)) if (!h.has(k)) h.set(k, v);
  return h;
}

async function parseBody(request) {
  if (request.method === "GET" || request.method === "HEAD") return {};
  const text = await request.text();
  if (!text) return {};
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    if (ct.includes("multipart/form-data")) return {};
    // Fall back to urlencoded parsing for clients that omit the content type.
    if (text.includes("=")) return Object.fromEntries(new URLSearchParams(text));
    return {};
  }
}

export function adapt(handler) {
  return async (request) => {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: withCors() });
    }

    const url = new URL(request.url);
    const query = {};
    for (const [k, v] of url.searchParams) {
      if (k in query) query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
      else query[k] = v;
    }
    let body;
    try {
      body = await parseBody(request);
    } catch {
      body = {};
    }

    const req = {
      method: request.method,
      query,
      body,
      headers: Object.fromEntries(request.headers),
      url: url.pathname + url.search,
    };

    return await new Promise((resolve) => {
      let statusCode = 200;
      const headers = {};
      let done = false;
      const finish = (payload, kind) => {
        if (done) return;
        done = true;
        const h = new Headers();
        for (const [k, v] of Object.entries(headers)) h.set(k, v);
        let out;
        if (kind === "json") {
          if (!h.has("content-type")) h.set("content-type", "application/json; charset=utf-8");
          out = JSON.stringify(payload === undefined ? null : payload);
        } else if (payload === undefined || payload === null) {
          out = "";
        } else if (typeof payload === "object" && !Buffer.isBuffer(payload)) {
          if (!h.has("content-type")) h.set("content-type", "application/json; charset=utf-8");
          out = JSON.stringify(payload);
        } else {
          if (!h.has("content-type")) h.set("content-type", "text/html; charset=utf-8");
          out = Buffer.isBuffer(payload) ? payload : String(payload);
        }
        resolve(new Response(out, { status: statusCode, headers: withCors(h) }));
      };
      const res = {
        status(code) { statusCode = code; return res; },
        setHeader(k, v) { headers[String(k).toLowerCase()] = v; return res; },
        getHeader(k) { return headers[String(k).toLowerCase()]; },
        json(obj) { finish(obj, "json"); return res; },
        send(data) { finish(data, "send"); return res; },
        end(data) { finish(data, "send"); return res; },
        write() { return true; },
        get headersSent() { return done; },
      };

      Promise.resolve()
        .then(() => handler(req, res))
        .then(() => {
          // Handler returned without responding (shouldn't normally happen).
        })
        .catch((err) => {
          console.error("Handler error:", err);
          statusCode = 500;
          finish({ error: err && err.message ? err.message : String(err) }, "json");
        });
    });
  };
}

export { withCors, CORS };
