import chalk from 'chalk';
import { confirm, editor, select, checkbox } from '@inquirer/prompts';
import { GitService, UnstagedChanges } from '../utils/git.js';
import { StarCoderService, CommitMessage, StarCoderConfig } from '../lib/starcoder.js';
import { loadConfig } from './config.js';

export interface CommitOptions {
  yes?: boolean;
  edit?: boolean;
  dryRun?: boolean;
  device?: 'cpu' | 'gpu' | 'auto';
  all?: boolean;
}

export async function commitCommand(options: CommitOptions): Promise<void> {
  const git = new GitService();

  // Load config and merge with CLI options
  const savedConfig = await loadConfig();
  const starcoderConfig: Partial<StarCoderConfig> = {
    device: options.device || savedConfig.device || 'auto',
  };

  const starcoder = new StarCoderService(starcoderConfig);

  // Check if we're in a git repository
  if (!(await git.isGitRepo())) {
    console.error(chalk.red('Error: No estás en un repositorio git.'));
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
        console.log(chalk.yellow('No hay cambios para hacer commit.'));
        return;
      }

      // Show unstaged changes
      console.log(chalk.cyan('No hay archivos en staging. Cambios disponibles:\n'));
      displayUnstagedChanges(unstaged);

      // If --all flag, stage everything
      if (options.all) {
        console.log(chalk.blue('\nAgregando todos los archivos al staging...'));
        await git.stageAll();
      } else if (options.yes) {
        // Non-interactive mode without --all
        console.error(chalk.red('\nError: No hay archivos en staging. Usa --all para agregar todos.'));
        process.exit(1);
      } else {
        // Interactive: ask what to stage
        const filesToStage = await promptFilesToStage(unstaged);

        if (filesToStage.length === 0) {
          console.log(chalk.yellow('\nNo se seleccionaron archivos. Commit cancelado.'));
          return;
        }

        await git.stageFiles(filesToStage);
        console.log(chalk.green(`\n✓ ${filesToStage.length} archivo(s) agregados al staging.`));
      }
    }

    // Get staged changes
    console.log(chalk.blue('\nAnalizando cambios en staging...'));
    const changes = await git.getStagedChanges();

    // Display summary
    console.log(chalk.cyan('\nArchivos en staging:'));
    for (const file of changes.staged) {
      const statusColor = getStatusColor(file.status);
      console.log(
        `  ${statusColor(file.status.padEnd(10))} ${file.file} ` +
        chalk.green(`+${file.additions}`) + ' ' +
        chalk.red(`-${file.deletions}`)
      );
    }
    console.log(
      chalk.dim(`\nTotal: ${changes.summary.filesChanged} archivos, `) +
      chalk.green(`+${changes.summary.totalAdditions}`) + ' ' +
      chalk.red(`-${changes.summary.totalDeletions}`)
    );

    // Generate commit message
    console.log('');
    let commitMessage = await starcoder.generateCommitMessage(changes);

    // Show generated message
    console.log(chalk.cyan('\nMensaje de commit generado:'));
    console.log(chalk.bold.yellow(`\n  ${commitMessage.title}`));
    if (commitMessage.description) {
      console.log(chalk.dim(`\n  ${commitMessage.description.split('\n').join('\n  ')}`));
    }
    console.log('');

    // Dry run mode
    if (options.dryRun) {
      console.log(chalk.yellow('Modo dry-run: no se ejecutará el commit.'));
      return;
    }

    // Handle edit/confirm flow
    const finalMessage = await handleUserInteraction(commitMessage, options, starcoder);

    if (!finalMessage) {
      console.log(chalk.yellow('Commit cancelado.'));
      return;
    }

    // Execute commit
    const commitHash = await git.commit(finalMessage.title, finalMessage.description);
    console.log(chalk.green(`\n✓ Commit creado: ${commitHash}`));

  } catch (error) {
    if (error instanceof Error) {
      console.error(chalk.red(`\nError: ${error.message}`));
    } else {
      console.error(chalk.red('\nError desconocido'));
    }
    process.exit(1);
  }
}

function displayUnstagedChanges(unstaged: UnstagedChanges): void {
  if (unstaged.modified.length > 0) {
    console.log(chalk.yellow('  Modificados:'));
    unstaged.modified.forEach(f => console.log(chalk.yellow(`    M  ${f}`)));
  }
  if (unstaged.untracked.length > 0) {
    console.log(chalk.green('  Sin seguimiento:'));
    unstaged.untracked.forEach(f => console.log(chalk.green(`    ?  ${f}`)));
  }
  if (unstaged.deleted.length > 0) {
    console.log(chalk.red('  Eliminados:'));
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
    message: '¿Qué deseas hacer?',
    choices: [
      { value: 'all', name: 'Agregar todos los archivos' },
      { value: 'select', name: 'Seleccionar archivos' },
      { value: 'cancel', name: 'Cancelar' },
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
    message: 'Selecciona los archivos a agregar:',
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
    message: '¿Qué deseas hacer?',
    choices: [
      { value: 'confirm', name: 'Confirmar y hacer commit' },
      { value: 'edit', name: 'Editar mensaje' },
      { value: 'regenerate', name: 'Regenerar mensaje' },
      { value: 'cancel', name: 'Cancelar' },
    ],
  });

  switch (action) {
    case 'confirm':
      return message;
    case 'edit':
      return await editMessage(message);
    case 'regenerate':
      console.log(chalk.blue('\nRegenerando mensaje...'));
      const git = new GitService();
      const changes = await git.getStagedChanges();
      const newMessage = await starcoder.generateCommitMessage(changes);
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
    message: 'Edita el mensaje de commit:',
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
    message: '¿Confirmar commit con el mensaje editado?',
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
