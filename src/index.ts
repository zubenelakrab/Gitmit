#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import { commitCommand } from './commands/commit.js';
import { configCommand } from './commands/config.js';

const program = new Command();

program
  .name('gitmit')
  .description('AI-powered git commit message generator using StarCoder2 3B (local)')
  .version('1.0.0');

program
  .command('commit', { isDefault: true })
  .description('Analyze staged changes and generate a commit message')
  .option('-a, --all', 'Stage all changes before committing')
  .option('-y, --yes', 'Skip confirmation and commit directly')
  .option('-e, --edit', 'Open editor to modify the generated message')
  .option('-d, --dry-run', 'Show generated message without committing')
  .option('--cpu', 'Force CPU inference')
  .option('--gpu', 'Force GPU inference (WebGPU)')
  .action(async (options) => {
    // Map --cpu and --gpu flags to device option
    let device: 'cpu' | 'gpu' | 'auto' | undefined;
    if (options.cpu) device = 'cpu';
    else if (options.gpu) device = 'gpu';

    await commitCommand({
      all: options.all,
      yes: options.yes,
      edit: options.edit,
      dryRun: options.dryRun,
      device,
    });
  });

program
  .command('config [action]')
  .description('Configure gitmit settings (set|show|reset)')
  .action(async (action) => {
    await configCommand(action);
  });

program
  .command('analyze')
  .description('Only analyze changes without committing')
  .option('-a, --all', 'Include unstaged changes')
  .option('--cpu', 'Force CPU inference')
  .option('--gpu', 'Force GPU inference (WebGPU)')
  .action(async (options) => {
    let device: 'cpu' | 'gpu' | 'auto' | undefined;
    if (options.cpu) device = 'cpu';
    else if (options.gpu) device = 'gpu';

    await commitCommand({ dryRun: true, all: options.all, device });
  });

// Handle errors gracefully
program.exitOverride((err) => {
  if (err.code === 'commander.helpDisplayed') {
    process.exit(0);
  }
  console.error(chalk.red(err.message));
  process.exit(1);
});

// Parse arguments
async function main(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (error instanceof Error && error.message.includes('ExitPromptError')) {
      // User cancelled with Ctrl+C
      console.log(chalk.yellow('\nOperación cancelada.'));
      process.exit(0);
    }
    throw error;
  }
}

main().catch((error) => {
  console.error(chalk.red('Error fatal:'), error);
  process.exit(1);
});
