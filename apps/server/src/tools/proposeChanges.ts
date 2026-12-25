import { randomUUID } from "node:crypto";
import {
  applyBatch,
  BASELINE_LIMITS,
  DEFAULT_NODE_SIZE,
  diffGraphs,
  EDGE_COLORS,
  EDGE_PATTERNS,
  extendProposal,
  LIMITS,
  operationSchema,
  placeNodes,
  PROPOSAL_LIMIT,
} from "@strata/core";
import type { Graph, Operation, OperationError, PropertyPatch, PropertyValue } from "@strata/core";
import { ToolError } from "@strata/agent";
import type { Tool } from "@strata/agent";
import { z } from "zod";
import { connectionLine, counted, Lines, linksTo, mark, placed, quoted, whereIs } from "./lines.ts";
import type { Item } from "./lines.ts";
import type { Kind } from "./names.ts";
import type { View, Workspace } from "./workspace.ts";

const value = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.strictObject({ kind: z.enum(["date", "link"]), value: z.string() }),
]);
const properties = z
  .record(z.string(), value.nullable())
  .describe('Text, number or yes/no values, {"kind":"date"|"link","value":...}, or null to remove one.');

const newName = z
  .string()
  .regex(/^new:[A-Za-z0-9_-]{1,40}$/)
  .describe('A name of your own such as "new:backup", by which later changes of this call can refer to it.');
const ref = z.string().describe('An id, or the "as" name of an earlier change of this call.');
const color = z.enum(EDGE_COLORS).nullable().describe("Only when asked to. null is automatic.");
const pattern = z.enum(EDGE_PATTERNS).nullable().describe("Only when asked to. null is automatic.");

const nodeFields = {
  type: z.string().optional(),
  description: z.string().optional(),
  properties: properties.optional(),
};
const edgeFields = {
  type: z.string().optional(),
  name: z.string().optional(),
  properties: properties.optional(),
  color: color.optional(),
  pattern: pattern.optional(),
};
const position = { x: z.number().optional(), y: z.number().optional() };

const change = z.discriminatedUnion("do", [
  z.strictObject({
    do: z.literal("add_node"),
    as: newName,
    inside: ref.nullable().describe("The node to put it in, or null for the top of the model."),
    name: z.string(),
    ...nodeFields,
    ...position,
  }),
  z.strictObject({ do: z.literal("change_node"), node: ref, name: z.string().optional(), ...nodeFields }),
  z.strictObject({ do: z.literal("move_node"), node: ref, inside: ref.nullable().optional(), ...position }),
  z.strictObject({ do: z.literal("remove_node"), node: ref }),
  z.strictObject({ do: z.literal("connect"), as: newName.optional(), from: ref, to: ref, ...edgeFields }),
  z.strictObject({
    do: z.literal("change_connection"),
    connection: ref,
    from: ref.optional(),
    to: ref.optional(),
    ...edgeFields,
  }),
  z.strictObject({ do: z.literal("remove_connection"), connection: ref }),
  z.strictObject({ do: z.literal("change_model"), name: z.string().optional(), description: z.string().optional() }),
]);

const input = z.strictObject({ changes: z.array(change).min(1).max(PROPOSAL_LIMIT) });

type Change = z.infer<typeof change>;
type Values = z.infer<typeof properties>;

const valueOf = (given: z.infer<typeof value>): PropertyValue => {
  if (typeof given === "string") return { kind: "text", value: given };
  if (typeof given === "number") return { kind: "number", value: given };
  if (typeof given === "boolean") return { kind: "boolean", value: given };
  return given;
};

const patchOf = (given: Values = {}): PropertyPatch =>
  Object.fromEntries(Object.entries(given).map(([key, each]) => [key, each === null ? null : valueOf(each)]));

/** The properties of something new, which has none to remove. */
const propertiesOf = (given: Values = {}): Record<string, PropertyValue> =>
  Object.fromEntries(
    Object.entries(given).flatMap(([key, each]) => (each === null ? [] : [[key, valueOf(each)] as const])),
  );

/** Without what was not given, so that a change sets only what it names. */
const given = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, each]) => each !== undefined)) as Partial<T>;

interface Made {
  operations: Operation[];
  /** Each new node and connection, under the name the call gave it. */
  added: { as?: string; kind: Kind; id: string }[];
  /** Nodes that were added or moved to another layer without a place. */
  unplaced: Set<string>;
}

/** The operations of the changes, one each, in their order. */
function operationsOf(view: View, changes: readonly Change[]): Made {
  const names = new Map<string, { kind: Kind; id: string }>();
  const parents = new Map<string, string | null>();
  const made: Made = { operations: [], added: [], unplaced: new Set() };

  const find = (reference: string, needed: Kind): string => {
    if (!reference.startsWith("new:")) return view.names.find(reference, needed).id;
    const found = names.get(reference);
    if (!found) {
      throw new ToolError(`No earlier change of this call has "as": ${quoted(reference, 60)}. Give it there, or use an id.`);
    }
    if (found.kind !== needed) throw new ToolError(`"${reference}" is a ${found.kind}, where a ${needed} is needed.`);
    return found.id;
  };
  const add = (kind: Kind, as: string | undefined): string => {
    const id = randomUUID();
    if (as !== undefined) {
      if (names.has(as)) throw new ToolError(`"${as}" already names something in this call. Give each its own name.`);
      names.set(as, { kind, id });
    }
    made.added.push({ as, kind, id });
    return id;
  };
  const container = (reference: string | null) => (reference === null ? null : find(reference, "node"));
  const placeOf = ({ x, y }: { x?: number; y?: number }) => {
    if ((x === undefined) !== (y === undefined)) throw new ToolError("Give both x and y, or neither.");
    return x === undefined ? undefined : { x, y: y! };
  };

  const operation = (each: Change): Operation => {
    switch (each.do) {
      case "add_node": {
        const parentId = container(each.inside);
        const place = placeOf(each);
        const id = add("node", each.as);
        parents.set(id, parentId);
        if (!place) made.unplaced.add(id);
        return {
          op: "addNode",
          node: {
            id,
            parentId,
            type: each.type ?? "",
            name: each.name,
            description: each.description ?? "",
            properties: propertiesOf(each.properties),
            ...(place ?? { x: null, y: null }),
            ...DEFAULT_NODE_SIZE,
          },
        };
      }
      case "change_node": {
        const { type, name, description } = each;
        return {
          op: "updateNode",
          id: find(each.node, "node"),
          set: given({ type, name, description }),
          properties: patchOf(each.properties),
        };
      }
      case "move_node": {
        const id = find(each.node, "node");
        const place = placeOf(each);
        if (!place && each.inside === undefined) throw new ToolError("Say where: inside, or x and y.");
        const parentId = each.inside === undefined ? undefined : container(each.inside);
        if (place) made.unplaced.delete(id);
        else {
          // null is the top, so whether an earlier change said where it is takes `has`.
          const was = parents.has(id) ? parents.get(id) : view.graph.nodes.get(id)?.parentId;
          if (parentId !== was) made.unplaced.add(id);
        }
        if (parentId !== undefined) parents.set(id, parentId);
        return { op: "updateNode", id, set: given({ parentId, ...place }) };
      }
      case "remove_node":
        return { op: "removeNode", id: find(each.node, "node") };
      case "connect": {
        const [sourceId, targetId] = [find(each.from, "node"), find(each.to, "node")];
        return {
          op: "addEdge",
          edge: {
            id: add("connection", each.as),
            sourceId,
            targetId,
            type: each.type ?? "",
            name: each.name ?? "",
            color: each.color ?? null,
            pattern: each.pattern ?? null,
            properties: propertiesOf(each.properties),
          },
        };
      }
      case "change_connection": {
        const id = find(each.connection, "connection");
        const sourceId = each.from === undefined ? undefined : find(each.from, "node");
        const targetId = each.to === undefined ? undefined : find(each.to, "node");
        const { type, name, color, pattern } = each;
        return {
          op: "updateEdge",
          id,
          set: given({ sourceId, targetId, type, name, color, pattern }),
          properties: patchOf(each.properties),
        };
      }
      case "remove_connection":
        return { op: "removeEdge", id: find(each.connection, "connection") };
      case "change_model":
        return { op: "updateModel", set: given({ name: each.name, description: each.description }) };
    }
  };

  made.operations = changes.map((each, index) =>
    numbered(index, () => {
      // Checked by the same rules as a change made in the editor, which the schema here does not repeat.
      const checked = operationSchema.safeParse(operation(each));
      if (checked.success) return checked.data;
      const [issue] = checked.error.issues;
      const path = issue!.path.map(String);
      const at = path.indexOf("properties");
      const field = at < 0 ? path.at(-1) : `property ${quoted(path[at + 1] ?? "", 60)}`;
      throw new ToolError(`${field}: ${issue!.message}`);
    }),
  );
  return made;
}

/** Says which change a mistake is in, counting from 1. */
function numbered<T>(index: number, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    throw new ToolError(`Change ${index + 1}: ${error.message}`);
  }
}

/** Which of a proposal's limits the changes would take it past. */
function tooMany(of: "operations" | "record"): ToolError {
  const full =
    of === "record"
      ? "The proposal would remove more than can be kept track of: at most " +
        `${BASELINE_LIMITS.removed} removals, counting those inside later ones. Ask the person to accept what there is first.`
      : `A proposal holds at most ${PROPOSAL_LIMIT} operations, and these changes would take it past that. ` +
        "Propose fewer, or ask the person to accept what there is first.";
  return new ToolError(full);
}

/** Why the model does not take an operation, in the words of the call. */
function refusal({ index, code }: OperationError): ToolError {
  const why = {
    "parent-loop": "A node cannot be inside itself or inside something in it. Choose another place.",
    "not-found": "An earlier change of this call removes what this one names.",
    "too-many-properties": `It would have more than ${LIMITS.properties} properties.`,
    "duplicate-id": "What it adds is already there.",
  }[code];
  return new ToolError(`Change ${index + 1}: ${why}`);
}

const PLACE: readonly string[] = ["parentId", "x", "y"];

/** What a call did, as the card and the answer count it. */
function countsOf(before: Graph, after: Graph) {
  const operations = diffGraphs(before, after);
  const count = (matches: (each: Operation) => boolean) => operations.filter(matches).length;
  const gone = <T>(was: ReadonlyMap<string, T>, is: ReadonlyMap<string, T>) =>
    [...was.keys()].filter((id) => !is.has(id)).length;
  const sets = (each: Operation, matches: (field: string) => boolean) =>
    each.op === "updateNode" && Object.keys(each.set ?? {}).some(matches);

  const removed = { nodes: gone(before.nodes, after.nodes), connections: gone(before.edges, after.edges) };
  const nodes = [
    [count((each) => each.op === "addNode"), "added"],
    [count((each) => sets(each, (field) => PLACE.includes(field))), "moved"],
    [
      count(
        (each) =>
          each.op === "updateNode" &&
          (each.properties !== undefined || sets(each, (field) => !PLACE.includes(field))),
      ),
      "changed",
    ],
    [removed.nodes, "removed"],
  ] as const;
  const connections = [
    [count((each) => each.op === "addEdge"), "added"],
    [count((each) => each.op === "updateEdge"), "changed"],
    [removed.connections, "removed"],
  ] as const;
  const said = [
    ...(count((each) => each.op === "updateModel") ? ["model changed"] : []),
    ...nodes.filter(([many]) => many).map(([many, what]) => `${counted(many, "node")} ${what}`),
    ...connections.filter(([many]) => many).map(([many, what]) => `${counted(many, "connection")} ${what}`),
  ];
  return { said: said.join(", "), removed };
}

/** How long the proposal now is, or that there is none. */
const proposalHolds = (view: View, verb: string): string => {
  const length = view.proposal?.operations.length;
  return length ? `The proposal ${verb} ${length} of ${PROPOSAL_LIMIT} operations.` : "There is no open proposal.";
};

function result(view: View, after: View, made: Made, length: number) {
  const lines = new Lines();
  const links = linksTo(after);
  lines.add("Proposed. Nothing is saved until the person accepts it.");

  const { said, removed } = countsOf(view.graph, after.graph);
  const node = (id: string) => {
    const each = after.graph.nodes.get(id)!;
    return `${placed(after, each)}, ${whereIs(after, each.parentId)}${mark(after, id)}`;
  };
  const items: Item[] = [
    // Without what a later change of the same call removed again.
    ...made.added
      .filter(({ kind, id }) => (kind === "node" ? after.graph.nodes : after.graph.edges).has(id))
      .map(({ as, kind, id }): Item => {
        const name = as ?? `new ${kind}`;
        if (kind === "node") return { line: () => `${name} is ${node(id)}`, link: () => links.node(id) };
        return {
          line: () => `${name} is ${connectionLine(after, after.graph.edges.get(id)!)}${mark(after, id)}`,
          link: () => links.connection(id),
        };
      }),
    ...[...made.unplaced]
      .filter((id) => view.graph.nodes.has(id) && after.graph.nodes.has(id))
      .map((id): Item => ({ line: () => `moved ${node(id)}`, link: () => links.node(id) })),
  ];
  const shown = lines.addEach(items);
  if (shown < items.length) {
    const rest = items.length - shown;
    const are = rest === 1 ? "thing is" : "things are";
    lines.note(`${rest} more new or moved ${are} not listed: open_layer and search give their ids.`);
  }
  for (const operation of made.operations) {
    if (operation.op === "updateNode") links.node(operation.id);
    else if (operation.op === "updateEdge") links.connection(operation.id);
  }

  if (removed.nodes > 0) {
    lines.note(
      `This call removes ${counted(removed.nodes, "node")} and ${counted(removed.connections, "connection")}, ` +
        "counting what is inside and on the removed nodes.",
    );
  } else if (removed.connections > 0) {
    lines.note(`This call removes ${counted(removed.connections, "connection")}.`);
  }
  lines.note(
    length > 0 ? `The proposal now has ${length} of ${PROPOSAL_LIMIT} operations.` : "Nothing is left of the proposal.",
  );
  return { title: said ? `Proposed: ${said}` : "Proposed no change", text: lines.text(), links: links.all() };
}

export function proposeChanges(workspace: Workspace): Tool<z.infer<typeof input>> {
  return {
    name: "propose_changes",
    description:
      "Adds changes to the open proposal, which the person then accepts or discards. All of them are taken, or none " +
      "if one is wrong. A new node, or one moved to another layer, is given a free place unless x and y are given. " +
      "Removing a node removes what is inside it and its connections.",
    input,
    async run({ changes }) {
      return workspace.use((view) => {
        if (view.broken !== null) {
          throw new ToolError(
            `The open proposal no longer fits the model: ${view.broken} Call clear_proposal, then propose again.`,
          );
        }
        const made = operationsOf(view, changes);
        const applied = applyBatch(view.graph, made.operations);
        if (!applied.ok) throw refusal(applied.error);
        const places = placeNodes(
          applied.graph,
          [...made.unplaced].filter((id) => applied.graph.nodes.has(id)),
          view.base,
        );
        const operations = [...made.operations, ...places];
        const placedGraph = applyBatch(applied.graph, places);
        if (placedGraph.ok && diffGraphs(view.graph, placedGraph.graph).length === 0) {
          return {
            title: "Proposed no change",
            text: `Nothing changed: it is all as these changes would have it already.\n${proposalHolds(view, "stays as it was, with")}`,
          };
        }
        const extended = extendProposal(view.base, view.proposal, operations);
        if (!extended.ok) {
          // Too many is all there can be: the operations have just been applied to what the proposal makes.
          throw tooMany("of" in extended.error ? extended.error.of : "operations");
        }
        const after = workspace.propose(view, extended.proposal, extended.graph);
        return result(view, after, made, extended.proposal?.operations.length ?? 0);
      });
    },
  };
}
