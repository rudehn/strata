import { layerView } from "@strata/core";
import type { Graph, GraphEdge, GraphNode } from "@strata/core";
import { describe, expect, it } from "vitest";
import { connectionCalled, lineText, lineWords } from "./lineWords.ts";

const node = (id: string, name: string, parentId: string | null = null): GraphNode => ({
  id,
  parentId,
  type: "",
  name,
  description: "",
  properties: {},
  x: 0,
  y: 0,
  width: 184,
  height: 64,
});

type Link = [from: string, to: string, type?: string, name?: string];

// A rack holding a switch with two ports, and a group holding two things, beside a lone node.
const NODES = [
  node("lone", "Lone"),
  node("rack", "Rack"),
  node("switch", "Switch", "rack"),
  node("port1", "Port 1", "switch"),
  node("port2", "Port 2", "switch"),
  node("blank", "  ", "rack"),
  node("group", "Group"),
  node("one", "One", "group"),
  node("two", "Two", "group"),
];

function lineOf(links: Link[], nodes: GraphNode[] = NODES) {
  const edges = links.map(([sourceId, targetId, type = "", name = ""], index): GraphEdge => ({
    id: `${index}`,
    sourceId,
    targetId,
    type,
    name,
    color: null,
    pattern: null,
    properties: {},
  }));
  const graph: Graph = {
    name: "",
    description: "",
    nodes: new Map(nodes.map((each) => [each.id, each])),
    edges: new Map(edges.map((each) => [each.id, each])),
  };
  const [line, ...more] = layerView(graph, null).lines;
  expect(more).toEqual([]);
  return { graph, line: line! };
}

const words = (...links: Link[]) => {
  const { graph, line } = lineOf(links);
  return lineWords(graph, line);
};

describe("one connection", () => {
  it("says its name, and with the name its type when shown whole", () => {
    expect(words(["lone", "group", "cable", "Fiber"])).toEqual({
      main: "Fiber",
      ends: "",
      named: true,
      whole: { main: "Fiber (cable)", ends: "" },
    });
  });

  it("says a name and a type that differ only in case once", () => {
    expect(words(["lone", "group", "fiber", "Fiber"]).whole.main).toBe("Fiber");
  });

  it("says its type where it has no name, which is not a name", () => {
    expect(words(["lone", "group", "cable"])).toMatchObject({ main: "cable", named: false, whole: { main: "cable" } });
  });

  it("says nothing with neither", () => {
    expect(words(["lone", "group"])).toEqual({ main: "", ends: "", named: false, whole: { main: "", ends: "" } });
  });
});

describe("the type of one connection", () => {
  it("is told apart from none when a type is really called that", () => {
    expect(words(["lone", "group", "no type", "Fiber"]).whole.main).toBe("Fiber (“no type” (a type))");
    expect(words(["lone", "group", "no type"]).main).toBe("“no type” (a type)");
  });

  it("is said when it is only spaces, which would else look like none", () => {
    expect(words(["lone", "group", "  "]).main).toBe("“  ” (a type)");
    expect(words(["lone", "group", "  ", "Fiber"]).whole.main).toBe("Fiber (“  ” (a type))");
  });
});

describe("an end deeper than its card", () => {
  it("is named, with where it is when shown whole", () => {
    expect(words(["lone", "port1"])).toMatchObject({ ends: "to Port 1", whole: { ends: "to Rack / Switch / Port 1" } });
    expect(words(["port1", "lone"])).toMatchObject({ ends: "from Port 1", whole: { ends: "from Rack / Switch / Port 1" } });
  });

  it("is named with the other when both are", () => {
    expect(words(["port1", "one"])).toMatchObject({
      ends: "Port 1 to One",
      whole: { ends: "Rack / Switch / Port 1 to Group / One" },
    });
  });

  it("is left out when it has no name", () => {
    expect(words(["blank", "one"])).toMatchObject({ ends: "to One", whole: { ends: "to Group / One" } });
    expect(words(["lone", "blank"])).toMatchObject({ ends: "", whole: { ends: "" } });
  });

  it("is named when every connection of the line shares it, and not when they differ", () => {
    expect(words(["port1", "one"], ["port1", "two"]).ends).toBe("from Port 1");
    expect(words(["port1", "one"], ["port2", "one"]).ends).toBe("to One");
    expect(words(["port1", "one"], ["port2", "two"]).ends).toBe("");
  });
});

describe("several connections drawn as one line", () => {
  const many = (...types: string[]) => words(...types.map((type, index): Link => ["lone", index % 2 ? "one" : "two", type]));

  it("are counted by type, the most first, a number only where there is more than one", () => {
    expect(many("cable", "wi-fi", "wi-fi", "wi-fi", "wi-fi", "wi-fi", "wi-fi").main).toBe("wi-fi ×6, cable");
    expect(many("loads", "calls")).toMatchObject({ main: "calls, loads", named: true });
    expect(many("data", "data").main).toBe("data ×2");
  });

  it("say after two types how many are of others, so that the numbers add up", () => {
    const found = many("a", "a", "a", "b", "b", "c", "c", "d", "d");
    expect(found.main).toBe("a ×3, b ×2 and 4 others");
    expect(found.whole.main).toBe("a ×3, b ×2, c ×2, d ×2");
    expect(many("c", "b", "a").main).toBe("a, b and 1 other");
  });

  it("put types in order of number, then name, with numbers in names as numbers", () => {
    expect(many("v10", "v9", "v10", "v9").main).toBe("v9 ×2, v10 ×2");
  });

  it("count those without a type as no type", () => {
    expect(many("", "cable", "cable").main).toBe("cable ×2, no type");
  });

  it("tell a type called no type apart from none, as the list of types does", () => {
    expect(many("no type", "").main).toBe("“no type” (a type), no type");
  });

  it("are a number when none has a type", () => {
    expect(many("", "", "", "", "", "", "")).toMatchObject({ main: "7 connections", named: true });
  });

  it("do not say the name of one of them", () => {
    expect(words(["lone", "one", "", "writes"], ["lone", "two", "", "reads"]).main).toBe("2 connections");
  });
});

describe("what a screen reader is told", () => {
  const spoken = (...links: Link[]) => {
    const { graph, line } = lineOf(links);
    return lineText(graph, line).spoken;
  };

  it("is the whole text, with where each deeper end is in its place", () => {
    expect(spoken(["lone", "group"])).toBe("Connection from Lone to Group");
    expect(spoken(["port1", "group", "cable", "Fiber"])).toBe("Connection from Rack / Switch / Port 1 to Group: Fiber (cable)");
    expect(spoken(["lone", "one"], ["lone", "two"])).toBe("2 connections from Lone to Group");
    expect(spoken(["lone", "one", "a"], ["lone", "two", "b"])).toBe("Connections from Lone to Group: a, b");
  });
});

it("keeps right-to-left names from reordering what is around them", () => {
  const nodes = [node("lone", "Lone"), node("box", "Box"), node("deep", "שלום", "box")];
  const { graph, line } = lineOf([["lone", "deep", "אבג"]], nodes);
  expect(lineWords(graph, line)).toMatchObject({ main: "\u2068אבג\u2069", ends: "to \u2068שלום\u2069" });
});

describe("a line to the card for what is left out", () => {
  // "Port 1" is deep in the rack; the card stands for the rack and the lone node.
  const more = [{ id: "more:left" as const, nodes: [NODES[0]!, NODES[1]!] }];
  const toOne = (from: string[], type = "") => {
    const edges = from.map((sourceId, i): GraphEdge => ({
      id: `${i}`, sourceId, targetId: "one", type, name: "", color: null, pattern: null, properties: {},
    }));
    const graph: Graph = {
      name: "",
      description: "",
      nodes: new Map(NODES.map((each) => [each.id, each])),
      edges: new Map(edges.map((each) => [each.id, each])),
    };
    return { graph, line: { id: "more:left>group", sourceId: "more:left", targetId: "group", edges } };
  };

  it("counts what it stands for as any line does, and calls the card by its number", () => {
    const { graph, line } = toOne(["lone", "port1"], "a");

    const { words, spoken } = lineText(graph, line, more);

    expect(words.main).toBe("a ×2");
    expect(words.ends).toBe("to One");
    expect(spoken).toBe("Connections from 2 more to Group / One: a ×2");
  });

  it("names the one thing behind the card that all of it starts on, and where that is within what it stands for", () => {
    const { graph, line } = toOne(["port1", "port1"]);

    const { words } = lineText(graph, line, more);

    expect(words.ends).toBe("Port 1 to One");
    expect(words.whole.ends).toBe("Rack / Switch / Port 1 to Group / One");
  });
});

describe("what a connection is called in a list", () => {
  const called = (name: string, type: string) => connectionCalled({ name, type } as GraphEdge);

  it("is its name with the type after it, or the one it has, or nothing", () => {
    expect(called("Guest", "wi-fi")).toBe("Guest (wi-fi)");
    expect(called("", "wi-fi")).toBe("wi-fi");
    expect(called(" Guest ", "")).toBe("Guest");
    expect(called("", "")).toBe("");
    expect(called("Wi-Fi", "wi-fi")).toBe("Wi-Fi");
  });
});
