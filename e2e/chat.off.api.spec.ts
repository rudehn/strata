// A server with no language model set up: there is no chat, and all else is as ever.
import { expect, test } from "./fixtures.ts";

test.use({ chat: false });

test("has no chat", async ({ request, seed }) => {
  const { id } = await seed.model("Workshop");

  expect(await (await request.get("/api/settings")).json()).toEqual({ chat: null });
  const response = await request.post(`/api/models/${id}/chat`, { data: { messages: [], proposal: null } });
  expect(response.status()).toBe(404);
});
