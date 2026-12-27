import { createRequire } from "node:module";
import { adapt } from "../lib/vercel-compat.mjs";

const require = createRequire(import.meta.url);
const handler = require("../lib/handlers/process-junk.cjs");

export default adapt(handler);
