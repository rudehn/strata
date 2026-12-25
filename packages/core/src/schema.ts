import { z } from "zod";
import { listOf, recordOf } from "./firstWrong.ts";

export type PropertyValue =
  | { kind: "text"; value: string }
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "date"; value: string } // YYYY-MM-DD, a real date
  | { kind: "link"; value: string }; // http, https or mailto only

export type Properties = Record<string, PropertyValue>;

/** A change to some properties; null removes one. */
export type PropertyPatch = Record<string, PropertyValue | null>;

/** A value as people read it. */
export function asText({ kind, value }: PropertyValue): string {
  if (kind === "boolean") return value ? "yes" : "no";
  return String(value);
}

export interface GraphNode {
  id: string;
  parentId: string | null;
  type: string;
  name: string;
  description: string;
  properties: Properties;
  x: number | null;
  y: number | null;
  width: number;
  height: number;
}

/** By name, so that each theme has its own shade. Blue is left for what is selected. */
export const EDGE_COLORS = ["gray", "teal", "orange", "violet", "pink", "amber", "green", "red"] as const;
export const EDGE_PATTERNS = ["solid", "dashed", "dotted", "dash-dot", "long-dashed"] as const;
export type EdgeColor = (typeof EDGE_COLORS)[number];
export type EdgePattern = (typeof EDGE_PATTERNS)[number];

export interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  type: string;
  name: string;
  /** null is automatic, which goes by the type. */
  color: EdgeColor | null;
  pattern: EdgePattern | null;
  properties: Properties;
}

// Every field by name, for what has to go through them all. The types make sure that a field added to the model, a
// node or a connection is added here.
export const NODE_FIELDS = Object.keys({
  id: 0,
  parentId: 0,
  type: 0,
  name: 0,
  description: 0,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
} satisfies Record<Exclude<keyof GraphNode, "properties">, 0>) as Exclude<keyof GraphNode, "properties">[];
export const EDGE_FIELDS = Object.keys({
  id: 0,
  sourceId: 0,
  targetId: 0,
  type: 0,
  name: 0,
  color: 0,
  pattern: 0,
} satisfies Record<Exclude<keyof GraphEdge, "properties">, 0>) as Exclude<keyof GraphEdge, "properties">[];
export const MODEL_FIELDS = Object.keys({
  name: 0,
  description: 0,
} satisfies Record<Exclude<keyof Graph, "nodes" | "edges">, 0>) as Exclude<keyof Graph, "nodes" | "edges">[];

export interface Graph {
  readonly name: string;
  readonly description: string;
  readonly nodes: ReadonlyMap<string, GraphNode>;
  readonly edges: ReadonlyMap<string, GraphEdge>;
}

export type Operation =
  | { op: "updateModel"; set: { name?: string; description?: string } }
  | { op: "addNode"; node: GraphNode }
  | { op: "updateNode"; id: string; set?: Partial<Omit<GraphNode, "id" | "properties">>; properties?: PropertyPatch }
  | { op: "removeNode"; id: string }
  | { op: "addEdge"; edge: GraphEdge }
  | { op: "updateEdge"; id: string; set?: Partial<Omit<GraphEdge, "id" | "properties">>; properties?: PropertyPatch }
  | { op: "removeEdge"; id: string };

export const LIMITS = {
  name: 200,
  description: 10_000,
  type: 60,
  propertyKey: 100,
  propertyText: 10_000,
  properties: 100,
  // Operations in one batch. Undoing the removal of a model at the target size takes about 30,000.
  batch: 50_000,
  // Bytes in one request to the server, which is room for the largest batch of ordinary things.
  requestBytes: 32 * 1024 * 1024,
};

/** How long a deleted model is kept. */
export const TRASH_DAYS = 30;

export const DEFAULT_NODE_SIZE = { width: 184, height: 64 };

export function emptyGraph(name: string, description = ""): Graph {
  return { name, description, nodes: new Map(), edges: new Map() };
}

// Postgres stores neither NUL characters nor unpaired surrogates.
const textSchema = (limit: number) =>
  z
    .string()
    .max(limit, `Use at most ${limit} characters.`)
    .refine((value) => !value.includes("\0") && value.isWellFormed(), "Remove the unreadable characters.");

// Postgres reads ids back in lower case, so any other spelling would not survive a round trip.
const idSchema = z.uuid().refine((value) => value === value.toLowerCase(), "Write the id in lower case.");

const modelNameSchema = textSchema(LIMITS.name).refine((value) => value.trim() !== "", "Give the model a name.");
const nameSchema = textSchema(LIMITS.name);
const descriptionSchema = textSchema(LIMITS.description);
const typeSchema = textSchema(LIMITS.type);

export const modelSchema = z.strictObject({ name: modelNameSchema, description: descriptionSchema });

export const propertyKeySchema = textSchema(LIMITS.propertyKey).min(1, "Give the property a name.");

// A URL parser trims or drops these, so the link a client holds would not be the one the server stores.
const linkTextSchema = textSchema(LIMITS.propertyText).refine(
  (value) => !/[\s\p{Cc}]/u.test(value),
  "Enter a link that starts with http:, https: or mailto:, with no spaces or line breaks in it.",
);

export const propertyValueSchema: z.ZodType<PropertyValue> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), value: textSchema(LIMITS.propertyText) }),
  z.strictObject({ kind: z.literal("number"), value: z.number() }),
  z.strictObject({ kind: z.literal("boolean"), value: z.boolean() }),
  z.strictObject({ kind: z.literal("date"), value: z.iso.date("Enter a real date as YYYY-MM-DD.") }),
  z.strictObject({
    kind: z.literal("link"),
    value: linkTextSchema.pipe(
      z.url({ protocol: /^(https?|mailto)$/, error: "Enter a link that starts with http:, https: or mailto:." }),
    ),
  }),
]);

// z.record skips a "__proto__" key without saying so, which would lose what the caller sent.
function keyed<T>(valueSchema: z.ZodType<T>) {
  return z.preprocess(
    (input, context) => {
      if (typeof input === "object" && input !== null && Object.hasOwn(input, "__proto__")) {
        context.addIssue({ code: "custom", message: 'A property cannot be named "__proto__".' });
      }
      return input;
    },
    recordOf(propertyKeySchema, valueSchema),
  );
}

const propertiesSchema = keyed(propertyValueSchema).refine(
  (properties) => Object.keys(properties).length <= LIMITS.properties,
  `Use at most ${LIMITS.properties} properties.`,
);

const propertyPatchSchema = keyed(propertyValueSchema.nullable());

const nodeFields = {
  parentId: idSchema.nullable(),
  type: typeSchema,
  name: nameSchema,
  description: descriptionSchema,
  x: z.number().nullable(),
  y: z.number().nullable(),
  width: z.number().positive(),
  height: z.number().positive(),
};

const edgeFields = {
  sourceId: idSchema,
  targetId: idSchema,
  type: typeSchema,
  name: nameSchema,
  color: z.enum(EDGE_COLORS).nullable(),
  pattern: z.enum(EDGE_PATTERNS).nullable(),
};

export const nodeSchema: z.ZodType<GraphNode> = z.strictObject({
  id: idSchema,
  ...nodeFields,
  properties: propertiesSchema,
});

export const edgeSchema: z.ZodType<GraphEdge> = z.strictObject({
  id: idSchema,
  ...edgeFields,
  // A tab opened before these fields sends neither. Not on edgeFields, where a change would get them too.
  color: edgeFields.color.default(null),
  pattern: edgeFields.pattern.default(null),
  properties: propertiesSchema,
});

export const operationSchema: z.ZodType<Operation> = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("updateModel"), set: modelSchema.partial() }),
  z.strictObject({ op: z.literal("addNode"), node: nodeSchema }),
  z.strictObject({
    op: z.literal("updateNode"),
    id: idSchema,
    set: z.strictObject(nodeFields).partial().optional(),
    properties: propertyPatchSchema.optional(),
  }),
  z.strictObject({ op: z.literal("removeNode"), id: idSchema }),
  z.strictObject({ op: z.literal("addEdge"), edge: edgeSchema }),
  z.strictObject({
    op: z.literal("updateEdge"),
    id: idSchema,
    set: z.strictObject(edgeFields).partial().optional(),
    properties: propertyPatchSchema.optional(),
  }),
  z.strictObject({ op: z.literal("removeEdge"), id: idSchema }),
]);

export const batchSchema = listOf(operationSchema, LIMITS.batch, 1);
