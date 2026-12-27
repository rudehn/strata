import { describe, expect, it } from "vitest";
import { createEngine } from "./engine.ts";
import { force } from "./force.ts";
import { inputOf, inventedLayers, SLOW } from "./testLayers.ts";

describe("the variations of force", { timeout: SLOW }, () => {
  it("are three lengths of line, the plain one first", async () => {
    const engine = createEngine();
    const lengths: string[] = [];
    const variations = force(inputOf(inventedLayers.chain), {
      layout: (graph) => {
        lengths.push(graph.layoutOptions!["elk.stress.desiredEdgeLength"]!);
        expect(graph.layoutOptions).toMatchObject({ "elk.algorithm": "stress", "elk.stress.iterationLimit": "300" });
        return engine.layout(graph);
      },
    });
    for (const { lay } of variations) await lay();

    expect(lengths).toEqual(["280", "220", "360"]);
  });
});
