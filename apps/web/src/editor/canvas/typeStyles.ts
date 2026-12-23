// The icon and color of each type of node.
import { Box, Boxes, Database, ExternalLink, ListOrdered, Shapes, User } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { BUILT_IN_TYPES } from "@strata/core";

export interface TypeStyle {
  icon: LucideIcon;
  /** A token, for `var()`. */
  color: string;
}

const BUILT_IN: Record<(typeof BUILT_IN_TYPES)[number], TypeStyle> = {
  person: { icon: User, color: "--chart-7" },
  system: { icon: Boxes, color: "--chart-1" },
  service: { icon: Box, color: "--chart-3" },
  "data store": { icon: Database, color: "--chart-2" },
  queue: { icon: ListOrdered, color: "--chart-4" },
  external: { icon: ExternalLink, color: "--chart-5" },
};

const NEUTRAL: TypeStyle = { icon: Shapes, color: "--muted-foreground" };

export const typeStyle = (type: string): TypeStyle =>
  // Not `in`, which would find "constructor".
  Object.hasOwn(BUILT_IN, type) ? BUILT_IN[type as keyof typeof BUILT_IN] : NEUTRAL;
