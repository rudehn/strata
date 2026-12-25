import { describe, expect, it } from "vitest";
import { addNode, edge, id, node } from "./testFixtures.ts";
import { asText, DEFAULT_NODE_SIZE, EDGE_COLORS, EDGE_PATTERNS, LIMITS, batchSchema, applyBatch, emptyGraph, operationSchema } from "./index.ts";
import type { Properties } from "./index.ts";

const accepts = (operation: unknown) => operationSchema.safeParse(operation).success;
const addNodeWith = (fields: object) => ({ op: "addNode", node: { ...node(1), ...fields } });
const addEdgeWith = (fields: object) => ({ op: "addEdge", edge: { ...edge(3, 1, 2), ...fields } });
const withProperty = (value: unknown, key = "p") => addNodeWith({ properties: { [key]: value } });
const text = (value: string) => ({ kind: "text", value });

describe("property values", () => {
  it.each([
    text("Postgres"),
    { kind: "number", value: -1.5 },
    { kind: "boolean", value: false },
    { kind: "date", value: "2024-02-29" },
    { kind: "link", value: "https://example.com/docs" },
    { kind: "link", value: "http://example.com" },
    { kind: "link", value: "mailto:team@example.com" },
  ])("accepts $kind $value", (value) => {
    expect(accepts(withProperty(value))).toBe(true);
  });

  it.each([
    { kind: "number", value: Number.NaN },
    { kind: "number", value: Number.POSITIVE_INFINITY },
    { kind: "date", value: "2026-02-30" },
    { kind: "date", value: "2026-2-3" },
    { kind: "link", value: "javascript:alert(1)" },
    { kind: "link", value: "data:text/html,x" },
    { kind: "link", value: "example.com" },
    { kind: "color", value: "red" },
    { kind: "number", value: "1" },
  ])("refuses $kind $value", (value) => {
    expect(accepts(withProperty(value))).toBe(false);
  });
});

describe("limits", () => {
  const long = (length: number) => "a".repeat(length);
  const manyProperties = (count: number) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`p${i}`, text("v")]));

  it.each<[string, number, (value: string) => unknown]>([
    ["node name", LIMITS.name, (value) => addNodeWith({ name: value })],
    ["edge name", LIMITS.name, (value) => addEdgeWith({ name: value })],
    ["model name", LIMITS.name, (value) => ({ op: "updateModel", set: { name: value } })],
    ["model description", LIMITS.description, (value) => ({ op: "updateModel", set: { description: value } })],
    ["node description", LIMITS.description, (value) => addNodeWith({ description: value })],
    ["node type", LIMITS.type, (value) => addNodeWith({ type: value })],
    ["edge type", LIMITS.type, (value) => addEdgeWith({ type: value })],
    ["property key", LIMITS.propertyKey, (value) => withProperty(text("v"), value)],
    ["property text", LIMITS.propertyText, (value) => withProperty(text(value))],
    [
      "property link",
      LIMITS.propertyText,
      (value) => withProperty({ kind: "link", value: `https://example.com/${value.slice(20)}` }),
    ],
  ])("holds %s to %i characters", (_, limit, operation) => {
    expect(accepts(operation(long(limit)))).toBe(true);
    expect(accepts(operation(long(limit + 1)))).toBe(false);
  });

  it("holds properties to the limit", () => {
    expect(accepts(addNodeWith({ properties: manyProperties(LIMITS.properties) }))).toBe(true);
    expect(accepts(addNodeWith({ properties: manyProperties(LIMITS.properties + 1) }))).toBe(false);
  });

  it("holds a batch to 1 to 50,000 operations", () => {
    const batch = (length: number) => Array.from({ length }, () => ({ op: "removeNode", id: id(1) }));
    expect(batchSchema.safeParse(batch(0)).success).toBe(false);
    expect(batchSchema.safeParse(batch(1)).success).toBe(true);
    expect(batchSchema.safeParse(batch(50_000)).success).toBe(true);
    expect(batchSchema.safeParse(batch(50_001)).success).toBe(false);
  });
});

describe("ids", () => {
  it.each(["1", "", "not-a-uuid", "ABCDEF00-0000-4000-8000-000000000001"])("refuses the id %j", (bad) => {
    expect(accepts(addNodeWith({ id: bad }))).toBe(false);
    expect(accepts({ op: "removeEdge", id: bad })).toBe(false);
    expect(accepts(addNodeWith({ parentId: bad }))).toBe(false);
    expect(accepts(addEdgeWith({ sourceId: bad }))).toBe(false);
  });

  it("accepts an id from crypto.randomUUID", () => {
    expect(accepts(addNodeWith({ id: "3f2b8c1e-9a4d-4f6b-8e21-7c5d0a9b1e34" }))).toBe(true);
  });
});

describe("text", () => {
  it.each<[string, (value: string) => unknown]>([
    ["model name", (value) => ({ op: "updateModel", set: { name: value } })],
    ["model description", (value) => ({ op: "updateModel", set: { description: value } })],
    ["node name", (value) => addNodeWith({ name: value })],
    ["node description", (value) => addNodeWith({ description: value })],
    ["node type", (value) => addNodeWith({ type: value })],
    ["edge name", (value) => addEdgeWith({ name: value })],
    ["edge type", (value) => addEdgeWith({ type: value })],
    ["property key", (value) => withProperty(text("v"), value)],
    ["property text", (value) => withProperty(text(value))],
    ["property link", (value) => withProperty({ kind: "link", value: `https://example.com/${value}` })],
    ["patched key", (value) => ({ op: "updateNode", id: id(1), properties: { [value]: null } })],
  ])("refuses characters Postgres cannot store in a %s", (_, operation) => {
    expect(accepts(operation("a\u0000b"))).toBe(false);
    expect(accepts(operation("a\ud800b"))).toBe(false);
  });

  it("keeps emoji and markup unchanged", () => {
    const name = "Ledger 🧾 <b>x</b>";
    expect(operationSchema.parse(addNodeWith({ name }))).toMatchObject({ node: { name } });
  });

  it("refuses an empty property key", () => {
    expect(accepts(withProperty(text("v"), ""))).toBe(false);
  });

  it("refuses the property key __proto__ rather than dropping it", () => {
    const properties: unknown = JSON.parse('{"__proto__":{"kind":"text","value":"x"}}');
    expect(accepts(addNodeWith({ properties }))).toBe(false);
    expect(accepts({ op: "updateEdge", id: id(1), properties })).toBe(false);
  });

  // applyBatch does not validate, so it has to be safe with a key the schema would have refused.
  it("keeps a __proto__ key from reaching any prototype when applying", () => {
    const properties = JSON.parse('{"__proto__":{"kind":"text","value":"x"}}') as Properties;

    const result = applyBatch(emptyGraph("Shop"), [
      addNode(1, { properties }),
      addNode(2),
      { op: "updateNode", id: id(2), properties },
    ]);

    if (!result.ok) throw new Error(result.error.message);
    for (const node of result.graph.nodes.values()) {
      expect(Object.getPrototypeOf(node.properties)).toBe(Object.prototype);
      expect(Object.keys(node.properties)).toEqual(["__proto__"]);
    }
    expect(({} as Record<string, unknown>)["kind"]).toBeUndefined();
  });

  it.each([
    " https://example.com",
    "https://example.com ",
    "https://exa\nmple.com",
    "https://example.com/a\tb",
    "https://example.com/a b",
    "https://example.com/\u00a0",
    "https://example.com/\u0001",
    "https://example.com/\u007f",
  ])("refuses a link that holds %j rather than changing it", (value) => {
    const result = operationSchema.safeParse(withProperty({ kind: "link", value }));

    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter a link that starts with http:, https: or mailto:, with no spaces or line breaks in it.",
    ]);
  });

  it.each(["https://Example.com:443/A%20b?q=1#x", "mailto:someone@example.com"])("keeps the link %s as written", (value) => {
    const operation = withProperty({ kind: "link", value });
    expect(operationSchema.parse(operation)).toEqual(operation);
  });

  it("takes a connection sent without a color or a pattern as automatic", () => {
    const { color, pattern, ...older } = edge(3, 1, 2);

    expect(operationSchema.parse({ op: "addEdge", edge: older })).toEqual(addEdgeWith({ color, pattern }));
  });

  it("changes neither the color nor the pattern when a change does not name them", () => {
    const renamed = { op: "updateEdge", id: id(3), set: { name: "reads" } };

    expect(operationSchema.parse(renamed)).toStrictEqual(renamed);
  });

  it.each([...EDGE_COLORS.map((color) => ({ color })), ...EDGE_PATTERNS.map((pattern) => ({ pattern })), { color: null }])(
    "accepts a connection with %j, and a change to it",
    (look) => {
      expect(accepts(addEdgeWith(look))).toBe(true);
      expect(accepts({ op: "updateEdge", id: id(3), set: look })).toBe(true);
    },
  );

  it.each([{ color: "blue" }, { color: "" }, { pattern: "wavy" }])("refuses a connection with %j", (look) => {
    expect(accepts(addEdgeWith(look))).toBe(false);
    expect(accepts({ op: "updateEdge", id: id(3), set: look })).toBe(false);
  });

  it("allows an empty node or edge name", () => {
    expect(accepts(addNodeWith({ name: "" }))).toBe(true);
    expect(accepts(addEdgeWith({ name: "" }))).toBe(true);
    expect(accepts({ op: "updateNode", id: id(1), set: { name: "" } })).toBe(true);
  });

  it.each(["", "   "])("refuses the model name %j", (name) => {
    expect(accepts({ op: "updateModel", set: { name } })).toBe(false);
  });
});

describe("operations", () => {
  it.each([
    { op: "updateModel", set: { description: "A shop" } },
    addNodeWith({ x: null, y: null, type: "anything else" }),
    { op: "updateNode", id: id(1), set: { x: 8, parentId: id(2) }, properties: { engine: null } },
    { op: "updateNode", id: id(1), properties: { engine: text("Postgres") } },
    { op: "removeNode", id: id(1) },
    addEdgeWith({}),
    { op: "updateEdge", id: id(3), set: { targetId: id(1) } },
    { op: "removeEdge", id: id(3) },
  ])("accepts $op", (operation) => {
    expect(operationSchema.parse(operation)).toEqual(operation);
  });

  it.each([
    { op: "moveNode", id: id(1) },
    { op: "updateNode", id: id(1), set: { id: id(2) } },
    { op: "updateNode", id: id(1), set: { properties: {} } },
    { op: "updateNode", id: id(1), set: { colour: "red" } },
    addNodeWith({ width: 0 }),
    addNodeWith({ height: -1 }),
    addNodeWith({ x: Number.POSITIVE_INFINITY }),
    addNodeWith({ extra: true }),
  ])("refuses %j", (operation) => {
    expect(accepts(operation)).toBe(false);
  });
});

describe("constants", () => {
  it("starts a graph empty", () => {
    expect(emptyGraph("Shop")).toEqual({ name: "Shop", description: "", nodes: new Map(), edges: new Map() });
    expect(emptyGraph("Shop", "Sells things").description).toBe("Sells things");
  });

  it("gives a node a default size", () => {
    expect(DEFAULT_NODE_SIZE).toEqual({ width: 184, height: 64 });
  });
});

describe("a value as it is read", () => {
  it("writes each kind as text", () => {
    expect(asText({ kind: "number", value: 5 })).toBe("5");
    expect(asText({ kind: "boolean", value: false })).toBe("no");
    expect(asText({ kind: "date", value: "2026-01-02" })).toBe("2026-01-02");
  });
});
