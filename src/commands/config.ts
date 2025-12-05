import chalk from 'chalk';
import { select } from '@inquirer/prompts';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { listSupportedModels, SUPPORTED_MODELS, SupportedModelKey } from '../lib/starcoder.js';

const CONFIG_DIR = path.join(os.homedir(), '.config', 'gitmit');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export interface GitmitConfig {
  device?: 'cpu' | 'gpu' | 'auto';
  model?: string;
  maxTokens?: number;
  temperature?: number;
}

export async function configCommand(action?: string): Promise<void> {
  switch (action) {
    case 'set':
      await setConfig();
      break;
    case 'show':
      await showConfig();
      break;
    case 'reset':
      await resetConfig();
      break;
    default:
      await setConfig();
  }
}

async function setConfig(): Promise<void> {
  console.log(chalk.cyan('Gitmit Configuration\n'));

  // Model selection
  const models = listSupportedModels();
  const modelChoices = models.map(m => ({
    value: m.key,
    name: `${m.name} (${m.size})${m.recommended ? chalk.green(' recommended') : ''}`,
  }));

  const model = await select({
    message: 'AI Model:',
    choices: modelChoices,
    default: 'codegen-350m',
  });

  // Device selection
  const device = await select({
    message: 'Inference device:',
    choices: [
      { value: 'auto', name: 'Auto (detect GPU, fallback to CPU)' },
      { value: 'gpu', name: 'GPU (requires WebGPU)' },
      { value: 'cpu', name: 'CPU (slower but compatible)' },
    ],
    default: 'auto',
  });

  const config: GitmitConfig = {
    model: model as string,
    device: device as 'cpu' | 'gpu' | 'auto',
  };

  await saveConfig(config);
  console.log(chalk.green('\n✓ Configuration saved to ~/.config/gitmit/config.json'));

  const selectedModel = SUPPORTED_MODELS[model as SupportedModelKey];
  console.log(chalk.cyan(`\nNote: First run will download the model (${selectedModel.size}).`));
  console.log(chalk.dim('Models are cached in .cache/models/ in the current directory.'));
}

async function showConfig(): Promise<void> {
  try {
    const config = await loadConfig();
    console.log(chalk.cyan('Current configuration:\n'));

    const modelKey = config.model || 'codegen-350m';
    const modelInfo = SUPPORTED_MODELS[modelKey as SupportedModelKey];
    const modelName = modelInfo ? `${modelInfo.name} (${modelInfo.id})` : modelKey;

    console.log(`  Model: ${modelName}`);
    console.log(`  Device: ${config.device || 'auto'}`);

    console.log(chalk.dim('\nModels run locally with Transformers.js'));
    console.log(chalk.dim('Run "gitmit models" to see all available models.'));
  } catch {
    console.log(chalk.yellow('No configuration saved (using defaults).'));
    console.log(chalk.dim('\nDefaults:'));
    console.log(chalk.dim('  Model: codegen-350m'));
    console.log(chalk.dim('  Device: auto'));
    console.log(chalk.dim('\nRun "gitmit config set" to customize.'));
  }
}

async function resetConfig(): Promise<void> {
  try {
    await fs.unlink(CONFIG_FILE);
    console.log(chalk.green('✓ Configuration reset.'));
  } catch {
    console.log(chalk.yellow('No configuration to reset.'));
  }
}

async function saveConfig(config: GitmitConfig): Promise<void> {
  await fs.mkdir(CONFIG_DIR, { recursive: true });
  await fs.writeFile(CONFIG_FILE, JSON.stringify(config, null, 2));
}

export async function loadConfig(): Promise<GitmitConfig> {
  try {
    const content = await fs.readFile(CONFIG_FILE, 'utf-8');
    return JSON.parse(content);
  } catch {
    return {};
  }
}
