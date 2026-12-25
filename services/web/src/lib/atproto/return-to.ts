/** Resolves relative paths without ever matching a real origin. */
const BASE = "http://return-to.invalid";

/**
 * Where to send someone after atproto sign-in, or `/` when `value` is not a path
 * on this site. The value comes from the browser, so anything that could leave
 * the site (`https://…`, `//host`, `/\host`) is refused.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  try {
    const url = new URL(value, BASE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    // `/.//host` stays on BASE but serialises to `//host`, which a browser
    // would follow off the site.
    return url.origin === BASE && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}
