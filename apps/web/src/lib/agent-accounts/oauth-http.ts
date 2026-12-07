/** Token-endpoint style responses (OAuth 2.1 section 3.2.3): never cached. */
export function oauthJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Read a small application/x-www-form-urlencoded body, or null. */
export async function formBody(req: Request): Promise<URLSearchParams | null> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  if (Number(req.headers.get("content-length") ?? 0) > 4096) return null;
  const text = await req.text();
  if (text.length > 4096) return null;
  const form = new URLSearchParams(text);
  // Repeated parameters are ambiguous (RFC 6749 section 3.1): reject them.
  const keys = [...form.keys()];
  if (new Set(keys).size !== keys.length) return null;
  return form;
}
