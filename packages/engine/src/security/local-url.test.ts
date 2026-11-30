import { expect, it } from "vitest";
import { parseLoopbackUrl } from "./local-url";

it.each([
  ["http://localhost:3000/docs#intro", "http://localhost:3000/docs", 3000],
  ["http://127.0.0.1/", "http://127.0.0.1/", 80],
  ["http://[::1]:4000", "http://[::1]:4000/", 4000],
] as const)("normalizes the exact loopback authority in %s", (input, url, port) => {
  expect(parseLoopbackUrl(input)).toMatchObject({ ok: true, url, port });
});

it.each([
  null,
  "https://localhost:3000/",
  "http://localhost./",
  "http://user@localhost:3000/",
  "http://127.1:3000/",
  "http://127.0.0.2:3000/",
  "http://192.168.1.1:3000/",
  "http://169.254.169.254/",
  "http://[::ffff:127.0.0.1]:3000/",
  "http://localhost:65536/",
  "http://localhost:03000/",
  "http://localhost:3000/?key=value",
  "http://localhost:3000/%0a",
])("rejects %s before connecting", (target) => {
  expect(parseLoopbackUrl(target).ok).toBe(false);
});
