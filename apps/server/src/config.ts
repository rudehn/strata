import { readAgentConfig } from "@strata/agent";
import type { AgentConfig } from "@strata/agent";

export interface Config {
  databaseUrl: string;
  allowedHosts: string[];
  port: number;
  /** The language model of the chat, or null for no chat. */
  agent: AgentConfig | null;
}

/** Reads the settings from the environment, naming the first that is missing or wrong. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("Set DATABASE_URL to the Postgres connection string.");

  const allowedHosts = (env.ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter((host) => host !== "");
  if (allowedHosts.length === 0) throw new Error("Set ALLOWED_HOSTS to the host names people use, comma-separated.");

  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("Set PORT to a number from 1 to 65535.");

  return { databaseUrl, allowedHosts, port, agent: readAgentConfig(env) };
}
