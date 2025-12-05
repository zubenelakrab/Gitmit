import chalk from 'chalk';
import { select } from '@inquirer/prompts';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

const CONFIG_DIR = path.join(os.homedir(), '.config', 'gitmit');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

export interface GitmitConfig {
  device?: 'cpu' | 'gpu' | 'auto';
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
  console.log(chalk.cyan('Configuración de Gitmit\n'));
  console.log(chalk.dim('El modelo StarCoder2 3B se ejecuta localmente.\n'));

  const device = await select({
    message: 'Dispositivo para inferencia:',
    choices: [
      { value: 'auto', name: 'Auto (detectar GPU, fallback a CPU)' },
      { value: 'gpu', name: 'GPU (requiere WebGPU/CUDA)' },
      { value: 'cpu', name: 'CPU (más lento pero compatible)' },
    ],
    default: 'auto',
  });

  const config: GitmitConfig = {
    device: device as 'cpu' | 'gpu' | 'auto',
  };

  await saveConfig(config);
  console.log(chalk.green('\n✓ Configuración guardada en ~/.config/gitmit/config.json'));

  console.log(chalk.cyan('\nNota: La primera ejecución descargará el modelo (~6GB).'));
  console.log(chalk.dim('Los modelos se guardan en .cache/models/ del directorio actual.'));
}

async function showConfig(): Promise<void> {
  try {
    const config = await loadConfig();
    console.log(chalk.cyan('Configuración actual:\n'));

    console.log(`  Modelo: bigcode/starcoder2-3b (local)`);
    console.log(`  Dispositivo: ${config.device || 'auto'}`);
    console.log(`  Max Tokens: ${config.maxTokens || 150}`);
    console.log(`  Temperature: ${config.temperature || 0.2}`);

    console.log(chalk.dim('\nEl modelo se ejecuta localmente con Transformers.js'));
  } catch {
    console.log(chalk.yellow('No hay configuración guardada (usando valores por defecto).'));
    console.log(chalk.dim('\nValores por defecto:'));
    console.log(chalk.dim('  Modelo: bigcode/starcoder2-3b'));
    console.log(chalk.dim('  Dispositivo: auto'));
    console.log(chalk.dim('\nUsa "gitmit config set" para personalizar.'));
  }
}

async function resetConfig(): Promise<void> {
  try {
    await fs.unlink(CONFIG_FILE);
    console.log(chalk.green('✓ Configuración eliminada.'));
  } catch {
    console.log(chalk.yellow('No había configuración para eliminar.'));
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
