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

  it.each([
    ["don\u2019t", "don't"],
    ["don't", "don\u2019t"],
    ["\u201cmain\u201d", '"main"'],
    ["rack \u2013 2", "rack - 2"],
    ["\u2764\ufe0f", "\u2764"],
    ["\u2764", "\u2764\ufe0f"],
    ["S\u00f8ren", "soren"],
    ["\u0141\u00f3d\u017a", "lodz"],
    ["\u0110ur\u0111a", "durda"],
    ["\u0645\u064f\u062d\u064e\u0645\u064e\u0651\u062f", "\u0645\u062d\u0645\u062f"],
  ])("finds %j by %j, as people type it", (written, typed) => {
    expect(ids(graphOf([named(1, written)]), typed)).toEqual([id(1)]);
  });

  it("takes a word written with a hyphen and without it as the same, whichever way it is typed", () => {
    const graph = graphOf([named(1, "Wi-Fi point"), named(2, "wifi extender"), named(3, "Wi\u2011Fi bridge"), named(4, "Wire")]);
    const all = [id(3), id(2), id(1)];

    expect(ids(graph, "wifi").sort()).toEqual([...all].sort());
    expect(ids(graph, "wi-fi").sort()).toEqual([...all].sort());
    expect(ids(graph, "WI-F").sort()).toEqual([...all].sort());
    // Half way through typing the word.
    expect(ids(graph, "wi-").sort()).toEqual([id(1), id(2), id(3), id(4)].sort());
  });

  it("ranks a name that starts with the word typed, however either is hyphenated", () => {
    const graph = graphOf([named(1, "Guest wi-fi"), named(2, "Wi-Fi point")]);

    expect(ids(graph, "wifi")).toEqual([id(2), id(1)]);
  });

  it("keeps a hyphen that joins no letters", () => {
    const graph = graphOf([named(1, "Rack - 2"), named(2, "VLAN 10-20"), named(3, "Shelf 1020")]);

    expect(ids(graph, "-")).toEqual([id(1), id(2)]);
    expect(ids(graph, "1020")).toEqual([id(3)]);
    expect(ids(graph, "10-20")).toEqual([id(2)]);
  });

  it("finds a property by its name and value as they are shown", () => {
    const graph = graphOf([named(1, "A", { properties: { address: text("10.0.0.7") } })]);

    expect(searchGraph(graph, "address: 10", 50).found[0]!.match).toEqual({ field: "property", key: "address" });
  });

  it("puts what has no name last within a rank, so that it does not crowd out what has", () => {
    const unnamed = Array.from({ length: 55 }, (_, n) => edge(100 + n, 1, 2, { type: "ethernet" }));
    const graph = graphOf([named(1, "Alpha"), named(2, "Switch", { type: "ethernet switch" })], unnamed);

    const { found, total } = searchGraph(graph, "ethernet", 50);

    expect(total).toBe(56);
    expect(found[0]!.id).toBe(id(2));
  });

  it("orders numbers in names by their size", () => {
    const graph = graphOf([named(1, "Disk 10"), named(2, "Disk 2"), named(3, "disk 1")]);

    expect(ids(graph, "disk")).toEqual([id(3), id(2), id(1)]);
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

  it("takes a first search of accented text not much longer than one of plain text", () => {
    // 10,000 nodes and 20,000 connections. How long that takes depends on the machine, so it is compared with itself:
    // the limit in milliseconds is in the browser's timing tests.
    const model = (accented: boolean) => {
      const say = (value: string) =>
        // Every "e" too, as in a language that writes most of them with an accent.
        accented ? value.replaceAll("e", "é") : value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("’", "'").replaceAll("œ", "oe");
      const properties = (n: number): Record<string, PropertyValue> => ({
        address: text(`10.0.${n % 250}.${n % 199}`),
        [say("propriétaire")]: text(say(`Équipe numéro ${n % 13}`)),
        ports: { kind: "number", value: n % 48 },
        [say("acheté")]: { kind: "date", value: "2025-03-09" },
        note: text(say(`Rangé près de l’entrée, étagère ${n}`)),
      });
      return graphOf(
        Array.from({ length: 10_000 }, (_, n) =>
          named(n + 1, say(`Nœud éloigné ${n}`), { description: say(`Numéro ${n} d’une série très répétée`), properties: properties(n) }),
        ),
        Array.from({ length: 20_000 }, (_, n) =>
          edge(20_000 + n, (n % 10_000) + 1, ((n + 1) % 10_000) + 1, { name: say(`câble ${n}`), properties: properties(n) }),
        ),
      );
    };
    const models = [model(false), model(true)] as const;
    const best = [Infinity, Infinity];
    // Turn about, so that a machine that slows part way slows both. New objects have not been folded.
    for (let run = 0; run < 10; run += 1) {
      for (const [index, of] of models.entries()) {
        const copies = (things: ReadonlyMap<string, object>) => [...things.values()].map((each) => ({ ...each }));
        const graph = graphOf(copies(of.nodes) as GraphNode[], copies(of.edges) as GraphEdge[]);
        const start = Date.now();
        expect(searchGraph(graph, "77", 50).total).toBeGreaterThan(0);
        best[index] = Math.min(best[index]!, Date.now() - start);
      }
    }
    expect(best[1]! / best[0]!).toBeLessThan(4.5);
  }, 60_000);
});

describe("a name with hyphens", () => {
  const names = ["web-*", "app-(old)", "foo--bar", "db-{id}", "3-phase", "-verbose"];

  it.each(names)("is found by itself: %s", (name) => {
    expect(ids(graphOf([named(1, name)]), name)).toEqual([id(1)]);
  });

  it("is found as it is being typed, up to each of its letters", () => {
    for (const name of names) {
      const graph = graphOf([named(1, name)]);
      for (let length = 1; length <= name.length; length++) expect(ids(graph, name.slice(0, length)), name.slice(0, length)).toEqual([id(1)]);
    }
  });
});

describe("where the text matched", () => {
  const hits = (value: string, query: string) => matchRanges(value, query).map(([from, to]) => value.slice(from, to));

  it("marks a word with its hyphen when it was typed without, and the other way round", () => {
    expect(hits("A Wi-Fi point", "wifi")).toEqual(["Wi-Fi"]);
    expect(hits("A wifi point", "wi-fi")).toEqual(["wifi"]);
    expect(hits("A Wi-Fi point", "fi po")).toEqual(["Fi", "po"]);
    expect(hits("A Wi-Fi point", "wi-")).toEqual(["Wi"]);
  });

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

it("counts what matches when asked for none of it", () => {
  const graph = { name: "", description: "", nodes: new Map([[id(1), node(1)]]), edges: new Map() };

  expect(searchGraph(graph, "node", 0)).toEqual({ found: [], total: 1 });
});
