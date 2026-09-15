#!/usr/bin/env node

import { runCli } from "./cli.js";

// Let Node finish outstanding cleanup rather than terminating with process.exit().
process.exitCode = await runCli(process.argv.slice(2));
