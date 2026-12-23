import { describe, expect, it } from "vitest";
import { matchRanges, searchGraph } from "./index.ts";
import type { Graph, GraphEdge, GraphNode, PropertyValue } from "./index.ts";
import { edge, id, node } from "./testFixtures.ts";

function graphOf(nodes: GraphNode[], edges: GraphEdge[] = []): Graph {
  return {
    name: "Home",
    description: "",
    nodes: new Map(nodes.map((each) => [each.id, each])),
    edges: new Map(edges.map((each) => [each.id, each])),
  };
}

const named = (n: number, name: string, fields: Partial<GraphNode> = {}) => node(n, { name, type: "", ...fields });
const text = (value: string): PropertyValue => ({ kind: "text", value });
const ids = (graph: Graph, query: string) => searchGraph(graph, query, 50).found.map((found) => found.id);

describe("searching a model", () => {
  it("takes no notice of case or accents, on either side", () => {
    const graph = graphOf([named(1, "Café Router"), named(2, "ZURICH"), named(3, "İstanbul"), named(4, "Straße")]);

    expect(ids(graph, "cafe")).toEqual([id(1)]);
    expect(ids(graph, "CAFÉ")).toEqual([id(1)]);
    // The accent typed as a mark of its own.
    expect(ids(graph, "cafe\u0301")).toEqual([id(1)]);
    expect(ids(graph, "Zürich")).toEqual([id(2)]);
    expect(ids(graph, "istanbul")).toEqual([id(3)]);
    expect(ids(graph, "STRASSE")).toEqual([id(4)]);
  });

  it("finds nothing for no text", () => {
    const graph = graphOf([named(1, "Router")]);

    expect(searchGraph(graph, "", 50)).toEqual({ found: [], total: 0 });
    expect(searchGraph(graph, "  \n ", 50)).toEqual({ found: [], total: 0 });
  });

  it("looks in names, types, descriptions and properties of nodes and connections, and says what matched", () => {
    const graph = graphOf(
      [
        named(1, "Alpha", { type: "server" }),
        named(2, "Bravo", { description: "Holds the\nphotographs" }),
        named(3, "Charlie", { properties: { Owner: text("Robin") } }),
      ],
      [edge(4, 1, 2, { name: "uplink", type: "fibre", properties: { speed: text("10 gigabit") } })],
    );

    expect(searchGraph(graph, "alpha", 50).found).toEqual([{ kind: "node", id: id(1) }]);
    expect(searchGraph(graph, "serv", 50).found).toEqual([{ kind: "node", id: id(1), match: { field: "type" } }]);
    expect(searchGraph(graph, "photo", 50).found).toEqual([
      { kind: "node", id: id(2), match: { field: "description" } },
    ]);
    expect(searchGraph(graph, "robin", 50).found).toEqual([
      { kind: "node", id: id(3), match: { field: "property", key: "Owner" } },
    ]);
    expect(searchGraph(graph, "owner", 50).found[0]!.match).toEqual({ field: "property", key: "Owner" });
    expect(searchGraph(graph, "uplink", 50).found).toEqual([{ kind: "edge", id: id(4) }]);
    expect(searchGraph(graph, "fibre", 50).found[0]!.match).toEqual({ field: "type" });
    expect(searchGraph(graph, "gigabit", 50).found[0]!.match).toEqual({ field: "property", key: "speed" });
  });

  it("wants every word, in any fields of the same thing", () => {
    const graph = graphOf([
      named(1, "Alpha", { type: "server", properties: { Room: text("attic") } }),
      named(2, "Attic", { type: "switch" }),
    ]);

    expect(ids(graph, "attic server")).toEqual([id(1)]);
    expect(ids(graph, "server alpha attic")).toEqual([id(1)]);
    expect(ids(graph, "alpha switch")).toEqual([]);
  });

  it("says where the words that are not in the name are", () => {
    const graph = graphOf([
      named(1, "Alpha", { description: "old", properties: { Room: text("attic"), Note: text("old attic") } }),
    ]);

    expect(searchGraph(graph, "alpha old attic", 50).found[0]!.match).toEqual({ field: "property", key: "Note" });
  });

  it("matches numbers, dates, links and yes or no as they are shown", () => {
    const graph = graphOf([
      named(1, "A", { properties: { ports: { kind: "number", value: 48 } } }),
      named(2, "B", { properties: { bought: { kind: "date", value: "2025-03-09" } } }),
      named(3, "C", { properties: { manual: { kind: "link", value: "https://example.com/guide" } } }),
      named(4, "D", { properties: { backed: { kind: "boolean", value: true } } }),
      named(5, "E", { properties: { backed: { kind: "boolean", value: false } } }),
    ]);

    expect(ids(graph, "48")).toEqual([id(1)]);
    expect(ids(graph, "2025-03")).toEqual([id(2)]);
    expect(ids(graph, "example.com/guide")).toEqual([id(3)]);
    expect(ids(graph, "yes")).toEqual([id(4)]);
    expect(ids(graph, "backed no")).toEqual([id(5)]);
    expect(ids(graph, "true")).toEqual([]);
  });

  it("finds an address by any part of it", () => {
    const graph = graphOf([named(1, "A", { properties: { address: text("10.0.0.7") } })]);

    expect(ids(graph, "0.7")).toEqual([id(1)]);
  });

  it("lists names that start with the text, then names that hold it, then the rest, each in order of name", () => {
    const graph = graphOf(
      [
        named(1, "Zed", { type: "web" }),
        named(2, "Old web"),
        named(3, "web b"),
        named(4, "Web a"),
        named(5, "Another", { description: "the web" }),
      ],
      [edge(6, 1, 2, { name: "webhook" })],
    );

    expect(ids(graph, "WEB")).toEqual([id(4), id(3), id(6), id(2), id(5), id(1)]);
  });

  it("ranks by the whole text, spaces and all", () => {
    const graph = graphOf([named(1, "app, the web"), named(2, "My web  app"), named(3, "Web app")]);

    expect(ids(graph, " web   app ")).toEqual([id(3), id(2), id(1)]);
  });

  it("gives no more than asked for, with how many there are in all", () => {
    const graph = graphOf(Array.from({ length: 60 }, (_, n) => named(n + 1, `Disk ${String(n).padStart(2, "0")}`)));

    const { found, total } = searchGraph(graph, "disk", 50);

    expect(found).toHaveLength(50);
    expect(total).toBe(60);
    expect(found[0]!.id).toBe(id(1));
  });

  it("sees what has changed since the last search", () => {
    const before = named(1, "Router");

    expect(ids(graphOf([before]), "router")).toEqual([id(1)]);
    expect(ids(graphOf([{ ...before, name: "Switch" }]), "router")).toEqual([]);
  });

  it("answers within 100 ms for 10,000 nodes and 20,000 connections, the first time too", () => {
    const properties = (n: number): Record<string, PropertyValue> => ({
      address: text(`10.0.${n % 250}.${n % 199}`),
      owner: text(`Owner ${n % 13}`),
      ports: { kind: "number", value: n % 48 },
      bought: { kind: "date", value: "2025-03-09" },
      note: text(`Kept in the café, shelf ${n}`),
    });
    const make = () =>
      graphOf(
        Array.from({ length: 10_000 }, (_, n) =>
          named(n + 1, `Node ${n}`, { description: `Number ${n} of many`, properties: properties(n) }),
        ),
        Array.from({ length: 20_000 }, (_, n) =>
          edge(20_000 + n, (n % 10_000) + 1, ((n + 1) % 10_000) + 1, { name: `link ${n}`, properties: properties(n) }),
        ),
      );
    // The fastest of several runs, so that a busy machine does not fail it. Each first search is of new objects.
    const first: number[] = [];
    const again: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const graph = make();
      for (const [times, query] of [[first, "shelf 77"], [again, "o"]] as const) {
        const start = Date.now();
        expect(searchGraph(graph, query, 50).total).toBeGreaterThan(0);
        times.push(Date.now() - start);
      }
    }
    expect(Math.min(...first)).toBeLessThan(100);
    expect(Math.min(...again)).toBeLessThan(100);
  }, 30_000);
});

describe("where the text matched", () => {
  const hits = (value: string, query: string) => matchRanges(value, query).map(([from, to]) => value.slice(from, to));

  it("is found in the text as it is written", () => {
    expect(hits("The Café, again café", "cafe")).toEqual(["Café", "café"]);
    expect(hits("Cafe\u0301 au lait", "café")).toEqual(["Cafe\u0301"]);
    expect(hits("10.0.0.7", "0.7")).toEqual(["0.7"]);
    expect(hits("Straße 4", "ss")).toEqual(["ß"]);
    expect(hits("😀 web", "web")).toEqual(["web"]);
  });

  it("covers every word, joining those that overlap", () => {
    expect(hits("web application", "app web pli")).toEqual(["web", "appli"]);
    expect(hits("web", "none")).toEqual([]);
    expect(hits("web", "")).toEqual([]);
  });
});
