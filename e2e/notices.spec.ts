// The notices of the libraries in the files the app ships, which their licenses ask to go with them.
import { expect, test } from "./fixtures.ts";

test("the app serves the notices of what it ships, the layout engine's among them", async ({ request }) => {
  const response = await request.get("/licenses.txt");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/plain");
  const notices = await response.text();
  // Bundled for the worker alone, so there only if the worker's libraries are looked at too.
  expect(notices).toMatch(/^## elkjs - \d+\.\d+\.\d+ \(EPL-2\.0/m);
  expect(notices).toContain("Eclipse Public License - v 2.0");
  expect(notices).toMatch(/^## react - /m);
  // Fonts, which only the style sheet asks for.
  expect(notices).toMatch(/^## @fontsource-variable\/ibm-plex-sans - /m);
  expect(notices).toContain("SIL OPEN FONT LICENSE");
});
