#!/usr/bin/env node
/**
 * archflow CLI: validate / check / fmt / export. Commands and flags are listed in `commands.ts`.
 * Run: archflow <command> <file> … (bin/archflow runs this file with tsx)
 */
import { runCli } from "./run.js";

runCli(process.argv.slice(2));
