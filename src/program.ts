import { Command } from "commander";

import { registerAuthCommands } from "./commands/auth";
import { registerConfigCommand } from "./commands/config";
import { registerCompanyGraphCommands } from "./commands/company-graph";
import { registerDataCommands } from "./commands/data";
import { registerInitCommand } from "./commands/init";
import { registerSetupCommand } from "./commands/setup";
import { registerToolCommands } from "./commands/tools";

export function createProgram() {
  const program = new Command();

  program
    .name("bounty-cli")
    .description("Bounty marketing operations CLI")
    .version("0.1.7")
    .showHelpAfterError();

  registerAuthCommands(program);
  registerCompanyGraphCommands(program);
  registerConfigCommand(program);
  registerDataCommands(program);
  registerInitCommand(program);
  registerSetupCommand(program);
  registerToolCommands(program);

  return program;
}
