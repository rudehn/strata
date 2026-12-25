import { Handle, Position } from "@xyflow/react";

/** Where a line in view ends on a card that is not: the one handle React Flow asks for, and nothing to see. */
export function AwayEnd() {
  return <Handle type="source" position={Position.Top} isConnectable={false} />;
}
