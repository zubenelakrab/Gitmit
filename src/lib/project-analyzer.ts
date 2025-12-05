import type { GitChanges, StagedFile } from '../utils/git.js';

// Project type definitions
export type ProjectType =
  | 'nodejs'
  | 'python'
  | 'rust'
  | 'go'
  | 'java'
  | 'dotnet'
  | 'ruby'
  | 'php'
  | 'angular'
  | 'react'
  | 'vue'
  | 'svelte'
  | 'unknown';

export interface ProjectInfo {
  type: ProjectType;
  name: string;
  description: string;
  version?: string;
  framework?: string;
  isInitialCommit: boolean;
  mainLanguage: string;
  features: string[];
}

// Manifest file patterns for different project types
const PROJECT_MANIFESTS: Record<string, { type: ProjectType; nameField: string; descField?: string }> = {
  'package.json': { type: 'nodejs', nameField: 'name', descField: 'description' },
  'Cargo.toml': { type: 'rust', nameField: 'name', descField: 'description' },
  'pyproject.toml': { type: 'python', nameField: 'name', descField: 'description' },
  'setup.py': { type: 'python', nameField: 'name', descField: 'description' },
  'go.mod': { type: 'go', nameField: 'module' },
  'pom.xml': { type: 'java', nameField: 'artifactId', descField: 'description' },
  'build.gradle': { type: 'java', nameField: 'name' },
  '*.csproj': { type: 'dotnet', nameField: 'AssemblyName' },
  'Gemfile': { type: 'ruby', nameField: 'name' },
  'composer.json': { type: 'php', nameField: 'name', descField: 'description' },
};

// Framework detection patterns
const FRAMEWORK_PATTERNS: Record<string, { framework: string; type: ProjectType }> = {
  '@angular/core': { framework: 'Angular', type: 'angular' },
  'react': { framework: 'React', type: 'react' },
  'vue': { framework: 'Vue', type: 'vue' },
  'svelte': { framework: 'Svelte', type: 'svelte' },
  'next': { framework: 'Next.js', type: 'react' },
  'nuxt': { framework: 'Nuxt', type: 'vue' },
  'express': { framework: 'Express', type: 'nodejs' },
  'fastify': { framework: 'Fastify', type: 'nodejs' },
  'nestjs': { framework: 'NestJS', type: 'nodejs' },
  'django': { framework: 'Django', type: 'python' },
  'flask': { framework: 'Flask', type: 'python' },
  'fastapi': { framework: 'FastAPI', type: 'python' },
  'actix': { framework: 'Actix', type: 'rust' },
  'axum': { framework: 'Axum', type: 'rust' },
  'rocket': { framework: 'Rocket', type: 'rust' },
  'gin': { framework: 'Gin', type: 'go' },
  'echo': { framework: 'Echo', type: 'go' },
  'fiber': { framework: 'Fiber', type: 'go' },
  'spring': { framework: 'Spring', type: 'java' },
  'rails': { framework: 'Rails', type: 'ruby' },
  'laravel': { framework: 'Laravel', type: 'php' },
};

// Language extensions mapping
const LANGUAGE_EXTENSIONS: Record<string, string> = {
  'ts': 'TypeScript',
  'tsx': 'TypeScript',
  'js': 'JavaScript',
  'jsx': 'JavaScript',
  'py': 'Python',
  'rs': 'Rust',
  'go': 'Go',
  'java': 'Java',
  'kt': 'Kotlin',
  'cs': 'C#',
  'rb': 'Ruby',
  'php': 'PHP',
  'swift': 'Swift',
  'cpp': 'C++',
  'c': 'C',
  'scala': 'Scala',
  'ex': 'Elixir',
  'exs': 'Elixir',
  'hs': 'Haskell',
  'clj': 'Clojure',
  'dart': 'Dart',
  'vue': 'Vue',
  'svelte': 'Svelte',
};

export class ProjectAnalyzer {

  /**
   * Analyze the project based on staged changes
   */
  analyzeProject(changes: GitChanges): ProjectInfo {
    const files = changes.staged;
    const diff = changes.diff;

    // Check if this is an initial commit
    const isInitialCommit = this.detectInitialCommit(files);

    // Detect project type and info from manifest files
    const manifestInfo = this.parseManifestFromDiff(files, diff);

    // Detect main language
    const mainLanguage = this.detectMainLanguage(files);

    // Detect framework
    const framework = this.detectFramework(diff);

    // Extract features from the changes
    const features = this.extractFeatures(files, diff);

    return {
      type: manifestInfo.type || this.inferProjectType(files),
      name: manifestInfo.name || this.inferProjectName(files),
      description: manifestInfo.description || '',
      version: manifestInfo.version,
      framework: framework || manifestInfo.framework,
      isInitialCommit,
      mainLanguage,
      features,
    };
  }

  /**
   * Detect if this is an initial commit (new project)
   */
  private detectInitialCommit(files: StagedFile[]): boolean {
    // Check if all files are new
    const allNew = files.every(f => f.status === 'added');
    if (!allNew) return false;

    // Check for presence of common initial project files
    const hasManifest = files.some(f =>
      Object.keys(PROJECT_MANIFESTS).some(manifest =>
        f.file.endsWith(manifest) || f.file.includes(manifest.replace('*', ''))
      )
    );

    const hasReadme = files.some(f =>
      f.file.toLowerCase().includes('readme')
    );

    const hasGitignore = files.some(f =>
      f.file === '.gitignore' || f.file.endsWith('/.gitignore')
    );

    const hasSourceFiles = files.some(f => {
      const ext = f.file.split('.').pop()?.toLowerCase() || '';
      return Object.keys(LANGUAGE_EXTENSIONS).includes(ext);
    });

    // If we have manifest + source files + common project files, likely initial commit
    return hasManifest && hasSourceFiles && (hasReadme || hasGitignore);
  }

  /**
   * Parse project manifest file from diff to extract project info
   */
  private parseManifestFromDiff(files: StagedFile[], diff: string): Partial<ProjectInfo> {
    const info: Partial<ProjectInfo> = {};

    // Check for package.json (Node.js)
    if (files.some(f => f.file.endsWith('package.json'))) {
      const packageMatch = diff.match(/\+\s*"name"\s*:\s*"([^"]+)"/);
      const descMatch = diff.match(/\+\s*"description"\s*:\s*"([^"]+)"/);
      const versionMatch = diff.match(/\+\s*"version"\s*:\s*"([^"]+)"/);

      if (packageMatch) {
        info.type = 'nodejs';
        info.name = packageMatch[1];
      }
      if (descMatch) info.description = descMatch[1];
      if (versionMatch) info.version = versionMatch[1];

      // Check for bin field (CLI tool)
      if (diff.includes('"bin"')) {
        info.features = info.features || [];
        info.features.push('CLI tool');
      }
    }

    // Check for Cargo.toml (Rust)
    if (files.some(f => f.file.endsWith('Cargo.toml'))) {
      const nameMatch = diff.match(/\+\s*name\s*=\s*"([^"]+)"/);
      const descMatch = diff.match(/\+\s*description\s*=\s*"([^"]+)"/);
      const versionMatch = diff.match(/\+\s*version\s*=\s*"([^"]+)"/);

      if (nameMatch) {
        info.type = 'rust';
        info.name = nameMatch[1];
      }
      if (descMatch) info.description = descMatch[1];
      if (versionMatch) info.version = versionMatch[1];
    }

    // Check for pyproject.toml (Python)
    if (files.some(f => f.file.endsWith('pyproject.toml'))) {
      const nameMatch = diff.match(/\+\s*name\s*=\s*"([^"]+)"/);
      const descMatch = diff.match(/\+\s*description\s*=\s*"([^"]+)"/);
      const versionMatch = diff.match(/\+\s*version\s*=\s*"([^"]+)"/);

      if (nameMatch) {
        info.type = 'python';
        info.name = nameMatch[1];
      }
      if (descMatch) info.description = descMatch[1];
      if (versionMatch) info.version = versionMatch[1];
    }

    // Check for go.mod (Go)
    if (files.some(f => f.file.endsWith('go.mod'))) {
      const moduleMatch = diff.match(/\+\s*module\s+(\S+)/);
      if (moduleMatch) {
        info.type = 'go';
        info.name = moduleMatch[1]?.split('/').pop() || moduleMatch[1];
      }
    }

    return info;
  }

  /**
   * Detect the main programming language
   */
  private detectMainLanguage(files: StagedFile[]): string {
    const langCounts: Record<string, number> = {};

    for (const file of files) {
      const ext = file.file.split('.').pop()?.toLowerCase() || '';
      const lang = LANGUAGE_EXTENSIONS[ext];
      if (lang) {
        langCounts[lang] = (langCounts[lang] || 0) + file.additions;
      }
    }

    // Return language with most lines added
    let maxLang = 'Unknown';
    let maxCount = 0;
    for (const [lang, count] of Object.entries(langCounts)) {
      if (count > maxCount) {
        maxCount = count;
        maxLang = lang;
      }
    }

    return maxLang;
  }

  /**
   * Detect framework from dependencies in diff
   */
  private detectFramework(diff: string): string | undefined {
    // Extract only the package.json dependencies section to avoid false positives
    // Look for patterns like: +"dependency": "version"
    const dependencyPattern = /^\+\s*"([\w@/-]+)"\s*:\s*"[\^~]?\d/gm;
    const dependencies: string[] = [];

    let match;
    while ((match = dependencyPattern.exec(diff)) !== null) {
      if (match[1]) {
        dependencies.push(match[1]);
      }
    }

    for (const [dep, info] of Object.entries(FRAMEWORK_PATTERNS)) {
      // Check if dependency is in the extracted list
      if (dependencies.includes(dep)) {
        return info.framework;
      }
      // Check in Cargo.toml, pyproject.toml, etc. (more strict pattern)
      const cargoPattern = new RegExp(`^\\+\\s*${dep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`, 'm');
      if (cargoPattern.test(diff)) {
        return info.framework;
      }
    }
    return undefined;
  }

  /**
   * Infer project type from file extensions
   */
  private inferProjectType(files: StagedFile[]): ProjectType {
    const extensions = files.map(f => f.file.split('.').pop()?.toLowerCase() || '');

    if (extensions.includes('ts') || extensions.includes('tsx')) {
      // Only detect Angular if there's an angular.json config file
      if (files.some(f => f.file === 'angular.json' || f.file.endsWith('/angular.json'))) return 'angular';
      return 'nodejs';
    }
    if (extensions.includes('js') || extensions.includes('jsx')) return 'nodejs';
    if (extensions.includes('py')) return 'python';
    if (extensions.includes('rs')) return 'rust';
    if (extensions.includes('go')) return 'go';
    if (extensions.includes('java') || extensions.includes('kt')) return 'java';
    if (extensions.includes('cs')) return 'dotnet';
    if (extensions.includes('rb')) return 'ruby';
    if (extensions.includes('php')) return 'php';

    return 'unknown';
  }

  /**
   * Infer project name from directory structure
   */
  private inferProjectName(files: StagedFile[]): string {
    // Try to find root directory name
    const paths = files.map(f => f.file.split('/'));
    if (paths.length > 0 && paths[0] && paths[0].length > 1) {
      return paths[0][0] || 'project';
    }
    return 'project';
  }

  /**
   * Extract features from the codebase
   */
  private extractFeatures(files: StagedFile[], diff: string): string[] {
    const features: string[] = [];

    // Extract dependencies from package.json pattern: +"dep": "version"
    const depPattern = /^\+\s*"([\w@/-]+)"\s*:\s*"[\^~]?\d/gm;
    const dependencies: Set<string> = new Set();
    let match;
    while ((match = depPattern.exec(diff)) !== null) {
      if (match[1]) dependencies.add(match[1]);
    }

    // Detect CLI - check for bin field in package.json or CLI dependencies
    const hasBinField = /^\+\s*"bin"\s*:/m.test(diff);
    const hasCliDep = dependencies.has('commander') || dependencies.has('yargs') || dependencies.has('meow') || dependencies.has('cac');
    const hasShebang = diff.includes('#!/usr/bin/env');
    if (hasBinField || hasCliDep || hasShebang) {
      features.push('CLI interface');
    }

    // Detect API/Server - check for server framework dependencies
    const serverDeps = ['express', 'fastify', 'koa', 'hapi', 'restify', 'nestjs', '@nestjs/core'];
    if (serverDeps.some(dep => dependencies.has(dep))) {
      features.push('HTTP server/API');
    }

    // Detect Database - check for ORM/database dependencies
    const dbDeps = ['mongoose', 'sequelize', 'prisma', '@prisma/client', 'typeorm', 'knex', 'pg', 'mysql2', 'mongodb'];
    if (dbDeps.some(dep => dependencies.has(dep))) {
      features.push('Database integration');
    }

    // Detect Authentication - check for auth dependencies
    const authDeps = ['passport', 'jsonwebtoken', 'bcrypt', 'bcryptjs', '@auth0/auth0-spa-js', 'next-auth'];
    if (authDeps.some(dep => dependencies.has(dep))) {
      features.push('Authentication');
    }

    // Detect Testing - check for test files or testing dependencies
    const testDeps = ['jest', 'mocha', 'vitest', '@testing-library/react', 'cypress', 'playwright'];
    const hasTestFiles = files.some(f => f.file.includes('.test.') || f.file.includes('.spec.') || f.file.includes('__tests__'));
    if (testDeps.some(dep => dependencies.has(dep)) || hasTestFiles) {
      features.push('Test suite');
    }

    // Detect AI/ML - check for AI/ML dependencies
    const aiDeps = ['@xenova/transformers', 'openai', '@anthropic-ai/sdk', 'langchain', '@langchain/core', 'onnxruntime-node'];
    if (aiDeps.some(dep => dependencies.has(dep))) {
      features.push('AI/ML integration');
    }

    // Detect Docker - check for Docker files
    if (files.some(f => f.file === 'Dockerfile' || f.file.endsWith('/Dockerfile') ||
                        f.file === 'docker-compose.yml' || f.file === 'docker-compose.yaml')) {
      features.push('Docker support');
    }

    // Detect CI/CD - check for CI config files
    if (files.some(f => f.file.includes('.github/workflows/') ||
                        f.file === '.gitlab-ci.yml' ||
                        f.file === 'Jenkinsfile' ||
                        f.file === '.circleci/config.yml')) {
      features.push('CI/CD pipeline');
    }

    return features;
  }

  /**
   * Generate a human-readable project description
   */
  generateProjectDescription(info: ProjectInfo): string {
    const parts: string[] = [];

    // Framework/Language
    if (info.framework) {
      parts.push(`${info.framework} ${info.mainLanguage} project`);
    } else if (info.mainLanguage !== 'Unknown') {
      parts.push(`${info.mainLanguage} project`);
    }

    // Features
    if (info.features.length > 0) {
      parts.push(`with ${info.features.join(', ').toLowerCase()}`);
    }

    return parts.join(' ');
  }
}
