// The server's policy allows no eval. Zod, which core's schemas are made with, tries one to see whether it may compile
// its parsers, and though it goes on without, the browser reports each try as a violation. The try is made where a
// schema is, so this is to be the first import of the page and of each worker.
import { config } from "zod";

config({ jitless: true });
