#!/usr/bin/env node

import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const mainScript = join(__dirname, '..', 'dist', 'index.js');

const child = spawn('node', [mainScript, ...process.argv.slice(2)], {
  stdio: ['inherit', 'inherit', 'pipe'],
});

// Filter ONNX Runtime warnings from stderr
child.stderr.on('data', (data) => {
  const text = data.toString();
  const lines = text.split('\n');

  for (const line of lines) {
    if (line && !line.includes('[W:onnxruntime:')) {
      process.stderr.write(line + '\n');
    }
  }
});

child.on('close', (code) => {
  process.exit(code ?? 0);
});
