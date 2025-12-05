import chalk from 'chalk';
import { confirm, editor, select, checkbox } from '@inquirer/prompts';
import { GitService, UnstagedChanges } from '../utils/git.js';
import { StarCoderService, CommitMessage, StarCoderConfig, resolveModelId } from '../lib/starcoder.js';
import { ChangelogService } from '../lib/changelog.js';
import { loadConfig } from './config.js';

export interface CommitOptions {
  yes?: boolean;
  edit?: boolean;
  dryRun?: boolean;
  device?: 'cpu' | 'gpu' | 'auto';
  all?: boolean;
  changelog?: boolean | string;
  model?: string;
}

export async function commitCommand(options: CommitOptions): Promise<void> {
  const git = new GitService();

  // Load config and merge with CLI options
  const savedConfig = await loadConfig();
  const starcoderConfig: Partial<StarCoderConfig> = {
    device: options.device || savedConfig.device || 'auto',
  };

  // Resolve model from CLI option, saved config, or default
  if (options.model) {
    starcoderConfig.model = resolveModelId(options.model);
  } else if (savedConfig.model) {
    starcoderConfig.model = resolveModelId(savedConfig.model);
  }

  const starcoder = new StarCoderService(starcoderConfig);

  // Check if we're in a git repository
  if (!(await git.isGitRepo())) {
    console.error(chalk.red('Error: Not in a git repository.'));
    process.exit(1);
  }

  try {
    // Check for staged changes
    const hasStaged = await git.hasStagedChanges();

    if (!hasStaged) {
      // No staged changes - check for unstaged
      const unstaged = await git.getUnstagedChanges();
      const totalUnstaged = unstaged.modified.length + unstaged.untracked.length + unstaged.deleted.length;

      if (totalUnstaged === 0) {
        console.log(chalk.yellow('No changes to commit.'));
        return;
      }

      // Show unstaged changes
      console.log(chalk.cyan('No staged files. Available changes:\n'));
      displayUnstagedChanges(unstaged);

      // If --all flag, stage everything
      if (options.all) {
        console.log(chalk.blue('\nStaging all files...'));
        await git.stageAll();
      } else if (options.yes) {
        // Non-interactive mode without --all
        console.error(chalk.red('\nError: No staged files. Use --all to stage everything.'));
        process.exit(1);
      } else {
        // Interactive: ask what to stage
        const filesToStage = await promptFilesToStage(unstaged);

        if (filesToStage.length === 0) {
          console.log(chalk.yellow('\nNo files selected. Commit cancelled.'));
          return;
        }

        await git.stageFiles(filesToStage);
        console.log(chalk.green(`\n✓ ${filesToStage.length} file(s) staged.`));
      }
    }

    // Get staged changes
    console.log(chalk.blue('\nAnalyzing staged changes...'));
    const changes = await git.getStagedChanges();

    // Display summary
    console.log(chalk.cyan('\nStaged files:'));
    for (const file of changes.staged) {
      const statusColor = getStatusColor(file.status);
      console.log(
        `  ${statusColor(file.status.padEnd(10))} ${file.file} ` +
        chalk.green(`+${file.additions}`) + ' ' +
        chalk.red(`-${file.deletions}`)
      );
    }
    console.log(
      chalk.dim(`\nTotal: ${changes.summary.filesChanged} files, `) +
      chalk.green(`+${changes.summary.totalAdditions}`) + ' ' +
      chalk.red(`-${changes.summary.totalDeletions}`)
    );

    // Generate commit message
    console.log('');
    let commitMessage = await starcoder.generateCommitMessage(changes);

    // Show generated message
    console.log(chalk.cyan('\nGenerated commit message:'));
    console.log(chalk.bold.yellow(`\n  ${commitMessage.title}`));
    if (commitMessage.description) {
      console.log(chalk.dim(`\n  ${commitMessage.description.split('\n').join('\n  ')}`));
    }
    console.log('');

    // Dry run mode
    if (options.dryRun) {
      console.log(chalk.yellow('Dry-run mode: commit will not be executed.'));
      return;
    }

    // Handle edit/confirm flow
    const finalMessage = await handleUserInteraction(commitMessage, options, starcoder);

    if (!finalMessage) {
      console.log(chalk.yellow('Commit cancelled.'));
      return;
    }

    // Execute commit
    const commitHash = await git.commit(finalMessage.title, finalMessage.description);
    console.log(chalk.green(`\n✓ Commit created: ${commitHash}`));

    // Update changelog if requested
    if (options.changelog) {
      const changelogDir = typeof options.changelog === 'string' ? options.changelog : undefined;
      const changelog = new ChangelogService({ outputDir: changelogDir });

      const now = new Date();
      changelog.addEntry({
        date: now.toISOString().split('T')[0]!,
        time: now.toTimeString().slice(0, 5), // HH:MM
        title: finalMessage.title,
        description: finalMessage.description,
        hash: commitHash,
      });

      console.log(chalk.green(`✓ Changelog updated: ${changelog.getOutputPath()}`));
    }

  } catch (error) {
    if (error instanceof Error) {
      console.error(chalk.red(`\nError: ${error.message}`));
    } else {
      console.error(chalk.red('\nUnknown error'));
    }
    process.exit(1);
  }
}

function displayUnstagedChanges(unstaged: UnstagedChanges): void {
  if (unstaged.modified.length > 0) {
    console.log(chalk.yellow('  Modified:'));
    unstaged.modified.forEach(f => console.log(chalk.yellow(`    M  ${f}`)));
  }
  if (unstaged.untracked.length > 0) {
    console.log(chalk.green('  Untracked:'));
    unstaged.untracked.forEach(f => console.log(chalk.green(`    ?  ${f}`)));
  }
  if (unstaged.deleted.length > 0) {
    console.log(chalk.red('  Deleted:'));
    unstaged.deleted.forEach(f => console.log(chalk.red(`    D  ${f}`)));
  }
}

async function promptFilesToStage(unstaged: UnstagedChanges): Promise<string[]> {
  const allFiles = [
    ...unstaged.modified.map(f => ({ value: f, name: `${chalk.yellow('M')} ${f}` })),
    ...unstaged.untracked.map(f => ({ value: f, name: `${chalk.green('?')} ${f}` })),
    ...unstaged.deleted.map(f => ({ value: f, name: `${chalk.red('D')} ${f}` })),
  ];

  const action = await select({
    message: 'What would you like to do?',
    choices: [
      { value: 'all', name: 'Stage all files' },
      { value: 'select', name: 'Select files' },
      { value: 'cancel', name: 'Cancel' },
    ],
  });

  if (action === 'cancel') {
    return [];
  }

  if (action === 'all') {
    return [...unstaged.modified, ...unstaged.untracked, ...unstaged.deleted];
  }

  // Select specific files
  const selected = await checkbox({
    message: 'Select files to stage:',
    choices: allFiles,
  });

  return selected;
}

async function handleUserInteraction(
  message: CommitMessage,
  options: CommitOptions,
  starcoder: StarCoderService
): Promise<CommitMessage | null> {
  // Auto-confirm mode
  if (options.yes) {
    return message;
  }

  // Edit mode - always open editor
  if (options.edit) {
    return await editMessage(message);
  }

  // Interactive mode
  const action = await select({
    message: 'What would you like to do?',
    choices: [
      { value: 'confirm', name: 'Confirm and commit' },
      { value: 'edit', name: 'Edit message' },
      { value: 'regenerate', name: 'Regenerate message' },
      { value: 'cancel', name: 'Cancel' },
    ],
  });

  switch (action) {
    case 'confirm':
      return message;
    case 'edit':
      return await editMessage(message);
    case 'regenerate':
      console.log(chalk.blue('\nRegenerating message...'));
      const git = new GitService();
      const changes = await git.getStagedChanges();
      const newMessage = await starcoder.generateCommitMessage(changes);

      // Show the new message
      console.log(chalk.cyan('\nGenerated commit message:'));
      console.log(chalk.bold.yellow(`\n  ${newMessage.title}`));
      if (newMessage.description) {
        console.log(chalk.dim(`\n  ${newMessage.description.split('\n').join('\n  ')}`));
      }
      console.log('');

      return handleUserInteraction(newMessage, options, starcoder);
    case 'cancel':
      return null;
    default:
      return null;
  }
}

async function editMessage(message: CommitMessage): Promise<CommitMessage | null> {
  const fullMessage = message.description
    ? `${message.title}\n\n${message.description}`
    : message.title;

  const edited = await editor({
    message: 'Edit commit message:',
    default: fullMessage,
    postfix: '.md',
  });

  if (!edited.trim()) {
    return null;
  }

  const lines = edited.trim().split('\n');
  const title = lines[0] || '';
  const description = lines.slice(2).join('\n').trim();

  const shouldCommit = await confirm({
    message: 'Confirm commit with edited message?',
    default: true,
  });

  if (!shouldCommit) {
    return null;
  }

  return { title, description };
}

function getStatusColor(status: string): (text: string) => string {
  switch (status) {
    case 'added':
      return chalk.green;
    case 'deleted':
      return chalk.red;
    case 'modified':
      return chalk.yellow;
    case 'renamed':
      return chalk.blue;
    default:
      return chalk.white;
  }
}
