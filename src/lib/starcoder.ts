import { pipeline, env } from '@huggingface/transformers';
import ora from 'ora';
import type { GitChanges, StagedFile } from '../utils/git.js';
import { ProjectAnalyzer, ProjectInfo } from './project-analyzer.js';

// Configure transformers.js
env.cacheDir = './.cache/models';
env.allowLocalModels = true;

export interface CommitMessage {
  title: string;
  description: string;
}

// Curated list of supported models for text generation
// Only publicly accessible models from Hugging Face
export const SUPPORTED_MODELS = {
  // Qwen2.5 Coder - good balance of quality and speed
  'qwen-coder-small': {
    id: 'onnx-community/Qwen2.5-Coder-0.5B-Instruct',
    name: 'Qwen2.5 Coder 0.5B',
    description: 'Best quality - specialized for code understanding',
    size: '~1GB',
    recommended: true,
    isChat: true,
  },
  // Larger model (requires external tensors support)
  'qwen-coder': {
    id: 'onnx-community/Qwen2.5-Coder-1.5B-Instruct',
    name: 'Qwen2.5 Coder 1.5B',
    description: 'Larger model, may not work on all systems',
    size: '~3GB',
    recommended: false,
    isChat: true,
  },
  // Fast fallback model (uses pattern-based descriptions)
  'codegen-350m': {
    id: 'Xenova/codegen-350M-mono',
    name: 'CodeGen 350M',
    description: 'Fast, uses pattern-based descriptions',
    size: '~700MB',
    recommended: false,
    isChat: false,
  },
} as const;

export type SupportedModelKey = keyof typeof SUPPORTED_MODELS;

/**
 * Get model ID from shorthand key or return as-is if full ID
 */
export function resolveModelId(modelKey: string): string {
  if (modelKey in SUPPORTED_MODELS) {
    return SUPPORTED_MODELS[modelKey as SupportedModelKey].id;
  }
  // Check if it's already a full model ID
  for (const model of Object.values(SUPPORTED_MODELS)) {
    if (model.id === modelKey) return modelKey;
  }
  // Return as-is (custom model)
  return modelKey;
}

/**
 * List all supported models
 */
export function listSupportedModels(): Array<{
  key: string;
  id: string;
  name: string;
  description: string;
  size: string;
  recommended: boolean;
}> {
  return Object.entries(SUPPORTED_MODELS).map(([key, model]) => ({
    key,
    ...model,
  }));
}

export interface StarCoderConfig {
  model: string;
  device: 'cpu' | 'gpu' | 'auto';
  maxTokens: number;
  temperature: number;
}

const DEFAULT_CONFIG: StarCoderConfig = {
  model: SUPPORTED_MODELS['qwen-coder-small'].id,
  device: 'auto',
  maxTokens: 150,
  temperature: 0.7,
};

// Files/directories to ignore in analysis
const IGNORE_PATTERNS = [
  /[\\/]\.cache[\\/]/,        // .cache directories anywhere
  /^\.cache[\\/]/,            // .cache at root
  /[\\/]node_modules[\\/]/,
  /^node_modules[\\/]/,
  /[\\/]\.git[\\/]/,
  /[\\/]dist[\\/]/,
  /[\\/]build[\\/]/,
  /\.onnx$/i,                 // ONNX model files
  /package-lock\.json$/,
  /yarn\.lock$/,
  /pnpm-lock\.yaml$/,
];

// Patterns to detect what kind of changes were made
const CHANGE_PATTERNS = {
  // Functions/Methods
  functionAdd: /^\+\s*(export\s+)?(async\s+)?function\s+(\w+)/gm,
  methodAdd: /^\+\s*(public|private|protected)?\s*(async\s+)?(\w+)\s*\([^)]*\)\s*[:{]/gm,
  arrowFunctionAdd: /^\+\s*(export\s+)?(const|let)\s+(\w+)\s*=\s*(async\s+)?\([^)]*\)\s*=>/gm,

  // Classes/Interfaces
  classAdd: /^\+\s*(export\s+)?(abstract\s+)?class\s+(\w+)/gm,
  interfaceAdd: /^\+\s*(export\s+)?interface\s+(\w+)/gm,
  typeAdd: /^\+\s*(export\s+)?type\s+(\w+)/gm,

  // Imports
  importAdd: /^\+\s*import\s+.*from\s+['"]([^'"]+)['"]/gm,

  // CSS/Styles
  mixinAdd: /^\+\s*@mixin\s+([\w-]+)/gm,
  mixinInclude: /^\+\s*@include\s+([\w-]+)/gm,
  scssVariableAdd: /^\+\s*\$([\w-]+)\s*:/gm,
  cssClassAdd: /^\+\s*\.([\w-]+)\s*\{/gm,

  // React/Components
  componentAdd: /^\+\s*(export\s+)?(default\s+)?function\s+([A-Z]\w+)/gm,
  hookAdd: /^\+\s*(const|let)\s+(use[A-Z]\w+)/gm,

  // Error handling
  errorHandling: /^\+\s*(try|catch|throw|Error)/gm,

  // Tests
  testAdd: /^\+\s*(describe|it|test|expect)\s*\(/gm,
};

// Singleton for model caching across instances
let cachedGenerator: any = null;
let cachedModelName: string | null = null;

export class StarCoderService {
  private config: StarCoderConfig;
  private generator: any = null;
  private modelLoaded = false;
  private projectAnalyzer: ProjectAnalyzer;

  constructor(config: Partial<StarCoderConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.projectAnalyzer = new ProjectAnalyzer();

    // Reuse cached model if same model is requested
    if (cachedGenerator && cachedModelName === this.config.model) {
      this.generator = cachedGenerator;
      this.modelLoaded = true;
    }
  }

  /**
   * Preload model in background (can be called early)
   */
  static async preloadModel(modelName: string = DEFAULT_CONFIG.model): Promise<void> {
    if (cachedGenerator && cachedModelName === modelName) {
      return; // Already cached
    }

    const pipelineOptions: any = {};
    cachedGenerator = await pipeline('text-generation', modelName, pipelineOptions);
    cachedModelName = modelName;
  }

  /**
   * Check if model is already cached
   */
  static isModelCached(modelName?: string): boolean {
    if (!modelName) return cachedGenerator !== null;
    return cachedGenerator !== null && cachedModelName === modelName;
  }

  private async loadModel(): Promise<void> {
    if (this.modelLoaded && this.generator) {
      return;
    }

    // Check if model is already in global cache
    if (cachedGenerator && cachedModelName === this.config.model) {
      this.generator = cachedGenerator;
      this.modelLoaded = true;
      // Get friendly model name
      const modelKey = Object.entries(SUPPORTED_MODELS).find(
        ([_, m]) => m.id === this.config.model
      )?.[0];
      const modelName = modelKey
        ? SUPPORTED_MODELS[modelKey as SupportedModelKey].name
        : this.config.model;
      console.log(`🤖 Using cached model: ${modelName}`);
      return;
    }

    const spinner = ora({
      text: `Loading model ${this.config.model}...`,
      prefixText: '🤖',
      stream: process.stdout,
    }).start();

    try {
      spinner.text = `Downloading/loading model... (first time may take a while)`;

      const pipelineOptions: any = {
        progress_callback: (progress: any) => {
          if (progress.status === 'downloading') {
            const percent = progress.progress?.toFixed(1) || '0';
            spinner.text = `Downloading ${progress.file}: ${percent}%`;
          } else if (progress.status === 'loading') {
            spinner.text = `Loading model into memory...`;
          } else if (progress.status === 'ready') {
            spinner.text = `Model ready`;
          }
        },
      };

      // Note: WebGPU is only available in browsers, not Node.js
      // For Node.js, we use CPU by default

      this.generator = await pipeline('text-generation', this.config.model, pipelineOptions);

      // Cache the model globally
      cachedGenerator = this.generator;
      cachedModelName = this.config.model;

      this.modelLoaded = true;
      // Get friendly model name
      const modelKey = Object.entries(SUPPORTED_MODELS).find(
        ([_, m]) => m.id === this.config.model
      )?.[0];
      const modelName = modelKey
        ? SUPPORTED_MODELS[modelKey as SupportedModelKey].name
        : this.config.model;
      spinner.succeed(`Model loaded: ${modelName}`);
    } catch (error) {
      spinner.fail('Error loading model');
      throw error;
    }
  }

  async generateCommitMessage(changes: GitChanges): Promise<CommitMessage> {
    await this.loadModel();

    if (!this.generator) {
      throw new Error('Model failed to load');
    }

    const spinner = ora({
      text: 'Analyzing changes...',
      stream: process.stdout,
    }).start();

    try {
      // Filter out ignored files
      const filteredChanges = this.filterIgnoredFiles(changes);

      // Analyze the project context
      const projectInfo = this.projectAnalyzer.analyzeProject(filteredChanges);

      // Analyze the diff to understand what changed
      const analysis = this.analyzeDiff(filteredChanges);

      spinner.text = 'Generating commit message with AI...';

      // Generate title based on pattern analysis (fast, reliable)
      const title = this.generateTitle(analysis, filteredChanges, projectInfo);

      // Generate description using AI model
      const description = await this.generateAIDescription(analysis, filteredChanges, projectInfo);

      spinner.succeed('Message generated');

      return { title, description };
    } catch (error) {
      spinner.fail('Error generating message');
      throw error;
    }
  }

  /**
   * Generate description using the AI model
   */
  private async generateAIDescription(
    analysis: DiffAnalysis,
    changes: GitChanges,
    projectInfo: ProjectInfo
  ): Promise<string> {
    // Check if model is an instruction-following model
    const modelKey = Object.entries(SUPPORTED_MODELS).find(
      ([_, m]) => m.id === this.config.model
    )?.[0] as SupportedModelKey | undefined;

    const isChat = modelKey ? SUPPORTED_MODELS[modelKey].isChat : false;

    // For non-instruction models (like codegen), always use pattern-based
    if (!isChat) {
      return this.generateDescription(analysis, changes, projectInfo);
    }

    // Build context for the prompt - categorize files by status
    const addedFiles = changes.staged.filter(f => f.status === 'added').map(f => f.file.split('/').pop());
    const modifiedFiles = changes.staged.filter(f => f.status === 'modified').map(f => f.file.split('/').pop());
    const deletedFiles = changes.staged.filter(f => f.status === 'deleted').map(f => f.file.split('/').pop());

    // Build file changes summary
    const fileChanges: string[] = [];
    if (addedFiles.length > 0) {
      fileChanges.push(`Added: ${addedFiles.join(', ')}`);
    }
    if (modifiedFiles.length > 0) {
      fileChanges.push(`Modified: ${modifiedFiles.join(', ')}`);
    }
    if (deletedFiles.length > 0) {
      fileChanges.push(`Deleted: ${deletedFiles.join(', ')}`);
    }
    const filesSummary = fileChanges.join('\n');

    // Build a natural description of code changes
    const changeDetails: string[] = [];
    if (analysis.mixins.length > 0) {
      changeDetails.push(`new SCSS mixins: ${analysis.mixins.join(', ')}`);
    }
    if (analysis.classes.length > 0) {
      changeDetails.push(`new classes: ${analysis.classes.join(', ')}`);
    }
    if (analysis.functions.length > 0) {
      changeDetails.push(`new functions: ${analysis.functions.slice(0, 3).join(', ')}`);
    }
    if (analysis.components.length > 0) {
      changeDetails.push(`new components: ${analysis.components.join(', ')}`);
    }
    const codeChanges = changeDetails.length > 0
      ? `\nCode changes: ${changeDetails.join('; ')}`
      : '';

    // Create appropriate prompt based on model type
    let prompt: string;
    const isQwenCoder = this.config.model.toLowerCase().includes('qwen');

    // Get actual code snippet from the diff for context
    const codeSnippet = this.getCodeSnippet(changes.diff, 500);

    if (isQwenCoder) {
      // Qwen2.5 Coder uses ChatML format and understands code very well
      prompt = `<|im_start|>system
You are a helpful assistant that writes concise git commit descriptions.<|im_end|>
<|im_start|>user
Write a brief git commit description (1-2 sentences) for these changes:

${filesSummary}
${codeChanges}

Code diff:
\`\`\`
${codeSnippet}
\`\`\`

Be specific about what was changed and why. Do not include generic phrases.<|im_end|>
<|im_start|>assistant
`;
    } else if (isChat) {
      // Generic chat format
      prompt = `Describe this code change in one sentence:
${filesSummary}
Description:`;
    } else {
      // Code-completion style prompt
      const context = this.buildPromptContext(analysis, changes, projectInfo);
      prompt = `// Git commit message for ${projectInfo.mainLanguage} project
// Changes: ${context.replace(/\n/g, ', ')}
// Description: `;
    }

    try {
      // Use the AI model to generate
      const result = await this.generator(prompt, {
        max_new_tokens: isQwenCoder ? 120 : 60,
        temperature: 0.7,
        do_sample: true,
        top_p: 0.9,
        repetition_penalty: 1.1,
      });

      // Extract generated text
      let generated = result[0]?.generated_text || '';

      // For chat models, extract the completion
      if (isQwenCoder || isChat) {
        // Extract based on model type
        if (isQwenCoder) {
          // Qwen with @huggingface/transformers: special tokens are stripped
          // Output looks like: "system\nYou are...\nuser\n...\nassistant\n..."
          // Extract after the last "assistant\n" marker
          const markerWithTokens = '<|im_start|>assistant';
          const markerPlain = '\nassistant\n';

          let idx = generated.lastIndexOf(markerWithTokens);
          if (idx !== -1) {
            generated = generated.slice(idx + markerWithTokens.length);
          } else {
            idx = generated.lastIndexOf(markerPlain);
            if (idx !== -1) {
              generated = generated.slice(idx + markerPlain.length);
            } else if (generated.startsWith(prompt)) {
              generated = generated.slice(prompt.length);
            }
          }
          // Remove leading newline
          generated = generated.replace(/^\n/, '');
          // Stop at end token or next turn
          generated = generated.split('<|im_end|>')[0] || generated;
          generated = generated.split('<|im_start|>')[0] || generated;
          generated = generated.split('\nuser\n')[0] || generated;
          generated = generated.split('\nsystem\n')[0] || generated;
          // Remove any remaining special tokens
          generated = generated.replace(/<\|[^|]+\|>/g, '');
        } else if (generated.startsWith(prompt)) {
          generated = generated.slice(prompt.length);
        }

        // Clean up - take first meaningful paragraph
        generated = generated.split('\n\n')[0] || generated;
        generated = generated.split('```')[0] || generated;
      } else {
        // Remove the prompt from the output
        if (generated.startsWith(prompt)) {
          generated = generated.slice(prompt.length);
        }
        generated = generated.split('\n')[0] || '';
        generated = generated.split('//')[0] || '';
      }

      generated = generated.trim();

      // Clean up common issues
      // Remove leading/trailing quotes
      generated = generated.replace(/^["']+|["']+$/g, '');

      // Remove emojis and special characters
      generated = generated.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}•°¬­®∞©π★✨🔥🚀]+/gu, '');

      // Remove markdown formatting
      generated = generated.replace(/^\*+\s*/, '').replace(/\s*\*+$/, '');
      generated = generated.replace(/^#+\s*/, '');
      generated = generated.replace(/##[^#]*$/g, ''); // Remove trailing markdown headers

      // Remove trailing quotes and garbage
      generated = generated.replace(/["']+\s*$/g, '');
      generated = generated.replace(/\s+/g, ' '); // Normalize whitespace

      generated = generated.trim();

      // Truncate to first 2-3 sentences before validation
      if (generated.length > 200) {
        // Find sentence boundary (period, question mark, or exclamation)
        let cutoff = 200;
        for (let i = 199; i > 50; i--) {
          if (['.', '!', '?'].includes(generated[i]!) && generated[i + 1] === ' ') {
            cutoff = i + 1;
            break;
          }
        }
        // If no sentence boundary found, find word boundary
        if (cutoff === 200) {
          const lastSpace = generated.slice(0, 200).lastIndexOf(' ');
          if (lastSpace > 100) {
            cutoff = lastSpace;
          }
        }
        generated = generated.slice(0, cutoff).trim();
      }

      // Clean up placeholders and garbage
      generated = generated.replace(/\s*-\s*\([^)]*\)\s*/g, ' '); // Remove "(Briefly describe...)" etc
      generated = generated.replace(/#\w+/g, ''); // Remove hashtags
      generated = generated.replace(/`[^`]+`/g, (match: string) => match.replace(/\./g, '_')); // Protect dots inside backticks
      generated = generated.replace(/\s+/g, ' ').trim();

      // Find the first complete sentence (ends with period followed by space or end of string)
      // Look for period followed by space and capital letter, or period at end
      const sentenceEndMatch = generated.match(/^.+?\.\s+[A-Z]/);
      if (sentenceEndMatch && sentenceEndMatch[0].length >= 25) {
        // Keep up to the period
        generated = generated.slice(0, sentenceEndMatch[0].length - 2).trim();
      } else if (generated.length > 150) {
        // If long without clear sentence break, truncate at a reasonable point
        const lastPeriod = generated.lastIndexOf('. ');
        if (lastPeriod > 50) {
          generated = generated.slice(0, lastPeriod + 1);
        }
      }

      // Restore dots in backticks
      generated = generated.replace(/_/g, '.');

      // Remove incomplete fragments at the end
      generated = generated.replace(/\s+(This|That|It|The|And|Or|But)\s*$/i, '');
      generated = generated.replace(/[,;:]\s*$/, '.');

      // Validate output - reject code patterns and meta-text
      const looksLikeCode = /\{[^}]+\}|\([^)]*\)\s*[{=>]|;\s*$|^(const|let|var|function|import|export)\s/.test(generated);
      const tooShort = generated.length < 15;
      const hasGarbage = /^[~#*|]+/.test(generated) ||
                         generated.includes('http') ||
                         generated.includes('Xenova') ||
                         /^[^\w\s]/.test(generated);
      // Detect when model repeats the instruction or generates meta-text
      const isMetaText = /\b(task|instruction|commit description|following change|summarize|briefly)\b/i.test(generated) ||
                         /\[.*\]/.test(generated);
      // Detect hallucinations - mentions files/actions that don't match reality
      const mentionsWrongFiles = /README|\.env|typo|bug|fix/i.test(generated) &&
                                 !changes.staged.some(f => /README|\.env/i.test(f.file));
      const mentionsRename = /renamed?/i.test(generated) &&
                             !changes.staged.some(f => f.status === 'renamed');
      // Detect when model says "improvements" or "updated" for deleted files
      const deletedFileNames = changes.staged
        .filter(f => f.status === 'deleted')
        .map(f => f.file.split('/').pop()?.replace(/\.[^.]+$/, '').toLowerCase() || '');
      const mentionsDeletedAsUpdated = deletedFileNames.some(name =>
        name && generated.toLowerCase().includes(name) &&
        /\b(improv|updat|chang|modif|enhanc|add)\w*\b/i.test(generated)
      );

      // If AI output looks bad or hallucinates, use pattern-based
      if (looksLikeCode || tooShort || hasGarbage || isMetaText || mentionsWrongFiles || mentionsRename || mentionsDeletedAsUpdated) {
        return this.generateDescription(analysis, changes, projectInfo);
      }

      // Capitalize first letter
      if (generated.length > 0) {
        generated = generated.charAt(0).toUpperCase() + generated.slice(1);
      }

      // Ensure it ends with a period
      if (generated.length > 0 && !generated.endsWith('.') && !generated.endsWith('!')) {
        generated += '.';
      }

      // Append technical details
      const technicalDetails = this.getTechnicalDetails(analysis, changes);
      if (technicalDetails) {
        generated += '\n\n' + technicalDetails;
      }

      return generated;
    } catch {
      // Fall back to pattern-based description on error
      return this.generateDescription(analysis, changes, projectInfo);
    }
  }

  /**
   * Extract a meaningful code snippet from the diff
   */
  private getCodeSnippet(diff: string, maxLength: number): string {
    // Extract only the added/modified lines (starting with +)
    const lines = diff.split('\n');
    const relevantLines: string[] = [];

    for (const line of lines) {
      // Skip diff headers and metadata
      if (line.startsWith('diff --git') ||
          line.startsWith('index ') ||
          line.startsWith('---') ||
          line.startsWith('+++') ||
          line.startsWith('@@')) {
        continue;
      }

      // Include added lines (remove the + prefix)
      if (line.startsWith('+') && !line.startsWith('+++')) {
        relevantLines.push(line.slice(1));
      }
    }

    // Join and truncate
    let snippet = relevantLines.join('\n').trim();
    if (snippet.length > maxLength) {
      snippet = snippet.slice(0, maxLength) + '\n... (truncated)';
    }

    return snippet || '(no code changes detected)';
  }

  /**
   * Build context string for AI prompt
   */
  private buildPromptContext(
    analysis: DiffAnalysis,
    changes: GitChanges,
    projectInfo: ProjectInfo
  ): string {
    const lines: string[] = [];

    // Project info
    if (projectInfo.framework) {
      lines.push(`Project: ${projectInfo.framework} ${projectInfo.mainLanguage}`);
    } else if (projectInfo.mainLanguage !== 'Unknown') {
      lines.push(`Language: ${projectInfo.mainLanguage}`);
    }

    // Files changed
    const fileNames = changes.staged.map(f => f.file.split('/').pop()).join(', ');
    lines.push(`Files: ${fileNames}`);

    // What was added/modified
    if (analysis.classes.length > 0) {
      lines.push(`New classes: ${analysis.classes.join(', ')}`);
    }
    if (analysis.functions.length > 0) {
      lines.push(`New functions: ${analysis.functions.slice(0, 5).join(', ')}`);
    }
    if (analysis.mixins.length > 0) {
      lines.push(`New mixins: ${analysis.mixins.join(', ')}`);
    }
    if (analysis.components.length > 0) {
      lines.push(`New components: ${analysis.components.join(', ')}`);
    }

    // Stats
    lines.push(`Changes: +${analysis.addedLines} -${analysis.removedLines} lines`);

    return lines.join('\n');
  }

  /**
   * Get technical details for the description footer
   */
  private getTechnicalDetails(analysis: DiffAnalysis, changes: GitChanges): string {
    const details: string[] = [];

    if (analysis.mixins.length > 0) {
      details.push(`New mixins: ${analysis.mixins.join(', ')}`);
    }
    if (analysis.mixinIncludes.length > 0) {
      const uniqueIncludes = [...new Set(analysis.mixinIncludes)];
      details.push(`Applied mixins: ${uniqueIncludes.join(', ')}`);
    }
    if (analysis.classes.length > 0) {
      details.push(`Classes: ${analysis.classes.join(', ')}`);
    }
    if (analysis.interfaces.length > 0) {
      details.push(`Interfaces: ${analysis.interfaces.join(', ')}`);
    }

    // File summary
    const added = changes.staged.filter(f => f.status === 'added').map(f => f.file.split('/').pop());
    const modified = changes.staged.filter(f => f.status === 'modified').map(f => f.file.split('/').pop());

    if (added.length > 0) {
      details.push(`Added: ${added.join(', ')}`);
    }
    if (modified.length > 0) {
      details.push(`Modified: ${modified.join(', ')}`);
    }

    return details.join('\n');
  }

  private filterIgnoredFiles(changes: GitChanges): GitChanges {
    const filteredStaged = changes.staged.filter(file => {
      return !IGNORE_PATTERNS.some(pattern => pattern.test(file.file));
    });

    // Also filter the diff to only include relevant files
    let filteredDiff = changes.diff;
    for (const pattern of IGNORE_PATTERNS) {
      // Remove diff sections for ignored files
      const filePattern = new RegExp(`diff --git a/[^\\n]*${pattern.source}[^\\n]*\\n[\\s\\S]*?(?=diff --git|$)`, 'g');
      filteredDiff = filteredDiff.replace(filePattern, '');
    }

    return {
      ...changes,
      staged: filteredStaged,
      diff: filteredDiff,
      summary: {
        ...changes.summary,
        filesChanged: filteredStaged.length,
      },
    };
  }

  private analyzeDiff(changes: GitChanges): DiffAnalysis {
    const diff = changes.diff;
    const analysis: DiffAnalysis = {
      functions: [],
      classes: [],
      interfaces: [],
      types: [],
      imports: [],
      mixins: [],
      mixinIncludes: [],
      scssVariables: [],
      cssClasses: [],
      components: [],
      hooks: [],
      tests: [],
      hasErrorHandling: false,
      addedLines: 0,
      removedLines: 0,
      fileChanges: [],
    };

    // Count added/removed lines
    const lines = diff.split('\n');
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        analysis.addedLines++;
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        analysis.removedLines++;
      }
    }

    // Extract patterns - reset lastIndex for each regex
    const extractMatches = (pattern: RegExp, group: number): string[] => {
      pattern.lastIndex = 0;
      const matches: string[] = [];
      let match;
      while ((match = pattern.exec(diff)) !== null) {
        if (match[group]) {
          matches.push(match[group]);
        }
      }
      return [...new Set(matches)]; // Remove duplicates
    };

    // Extract code elements
    analysis.functions = extractMatches(CHANGE_PATTERNS.functionAdd, 3);
    analysis.functions.push(...extractMatches(CHANGE_PATTERNS.arrowFunctionAdd, 3));
    analysis.classes = extractMatches(CHANGE_PATTERNS.classAdd, 3);
    analysis.interfaces = extractMatches(CHANGE_PATTERNS.interfaceAdd, 2);
    analysis.types = extractMatches(CHANGE_PATTERNS.typeAdd, 2);
    analysis.imports = extractMatches(CHANGE_PATTERNS.importAdd, 1);

    // Extract style elements
    analysis.mixins = extractMatches(CHANGE_PATTERNS.mixinAdd, 1);
    analysis.mixinIncludes = extractMatches(CHANGE_PATTERNS.mixinInclude, 1);
    analysis.scssVariables = extractMatches(CHANGE_PATTERNS.scssVariableAdd, 1);
    analysis.cssClasses = extractMatches(CHANGE_PATTERNS.cssClassAdd, 1);

    // Extract React elements
    analysis.components = extractMatches(CHANGE_PATTERNS.componentAdd, 3);
    analysis.hooks = extractMatches(CHANGE_PATTERNS.hookAdd, 2);

    // Extract tests
    analysis.tests = extractMatches(CHANGE_PATTERNS.testAdd, 1);

    // Check for error handling
    CHANGE_PATTERNS.errorHandling.lastIndex = 0;
    analysis.hasErrorHandling = CHANGE_PATTERNS.errorHandling.test(diff);

    // Analyze each file
    for (const file of changes.staged) {
      analysis.fileChanges.push(this.analyzeFile(file));
    }

    return analysis;
  }

  private analyzeFile(file: StagedFile): FileChange {
    const ext = file.file.split('.').pop()?.toLowerCase() || '';
    const fileName = file.file.split('/').pop() || file.file;
    const dirPath = file.file.split('/').slice(0, -1).join('/');

    // Determine file category
    let category: FileCategory = 'other';
    if (['ts', 'tsx', 'js', 'jsx'].includes(ext)) {
      if (file.file.includes('test') || file.file.includes('spec')) {
        category = 'test';
      } else if (file.file.includes('component') || /^[A-Z]/.test(fileName)) {
        category = 'component';
      } else if (fileName.includes('hook') || fileName.startsWith('use')) {
        category = 'hook';
      } else if (file.file.includes('util') || file.file.includes('helper')) {
        category = 'utility';
      } else if (file.file.includes('service') || file.file.includes('api')) {
        category = 'service';
      } else {
        category = 'source';
      }
    } else if (['css', 'scss', 'sass', 'less'].includes(ext)) {
      category = 'style';
    } else if (['md', 'txt', 'rst'].includes(ext)) {
      category = 'docs';
    } else if (['json', 'yaml', 'yml', 'toml', 'ini'].includes(ext)) {
      category = 'config';
    }

    return {
      file: file.file,
      fileName,
      dirPath,
      ext,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      category,
    };
  }

  private generateTitle(analysis: DiffAnalysis, changes: GitChanges, projectInfo: ProjectInfo): string {
    const { fileChanges } = analysis;
    if (fileChanges.length === 0) {
      return 'chore: update files';
    }

    // Special handling for initial commits
    if (projectInfo.isInitialCommit) {
      return this.generateInitialCommitTitle(projectInfo);
    }

    // Determine commit type
    const type = this.determineCommitType(analysis, fileChanges);

    // Determine scope
    const scope = this.determineScope(fileChanges);

    // Generate concise description
    const description = this.generateTitleDescription(analysis, fileChanges);

    const scopePart = scope ? `(${scope})` : '';
    let title = `${type}${scopePart}: ${description}`;

    // Truncate if needed
    if (title.length > 72) {
      title = title.substring(0, 69) + '...';
    }

    return title;
  }

  private generateInitialCommitTitle(projectInfo: ProjectInfo): string {
    const parts: string[] = ['feat: initial commit'];

    if (projectInfo.name && projectInfo.name !== 'project') {
      parts[0] = `feat: initialize ${projectInfo.name}`;
    }

    if (projectInfo.framework) {
      parts[0] = `feat: initialize ${projectInfo.name || ''} ${projectInfo.framework} project`.trim();
    } else if (projectInfo.mainLanguage !== 'Unknown') {
      parts[0] = `feat: initialize ${projectInfo.name || ''} ${projectInfo.mainLanguage} project`.trim();
    }

    let title = parts[0]!;
    if (title.length > 72) {
      title = title.substring(0, 69) + '...';
    }

    return title;
  }

  private determineCommitType(analysis: DiffAnalysis, fileChanges: FileChange[]): string {
    const allAdded = fileChanges.every(f => f.status === 'added');
    const allDeleted = fileChanges.every(f => f.status === 'deleted');
    const hasTests = fileChanges.some(f => f.category === 'test');
    const hasDocs = fileChanges.some(f => f.category === 'docs');
    const hasStyles = fileChanges.some(f => f.category === 'style');
    const onlyStyles = fileChanges.every(f => f.category === 'style');

    // Check for specific patterns
    if (hasTests && fileChanges.every(f => f.category === 'test')) {
      return 'test';
    }
    if (hasDocs && fileChanges.every(f => f.category === 'docs')) {
      return 'docs';
    }
    if (onlyStyles) {
      return 'style';
    }

    // New features
    if (allAdded) {
      return 'feat';
    }

    // Deletions
    if (allDeleted) {
      return 'chore';
    }

    // Style changes with other files
    if (hasStyles && analysis.mixins.length > 0) {
      return 'style';
    }

    // Refactoring indicators
    if (analysis.removedLines > analysis.addedLines * 0.5 && analysis.addedLines > 0) {
      return 'refactor';
    }

    return 'feat';
  }

  private determineScope(fileChanges: FileChange[]): string {
    if (fileChanges.length === 0) return '';

    // If single file, use meaningful part of path
    if (fileChanges.length === 1) {
      const file = fileChanges[0]!;
      if (file.category === 'style' && file.dirPath.includes('styles')) {
        return 'styles';
      }
      if (file.dirPath) {
        const parts = file.dirPath.split('/');
        // Find most meaningful part (skip common prefixes)
        for (let i = parts.length - 1; i >= 0; i--) {
          const part = parts[i];
          if (part && !['src', 'app', 'lib', 'frontend', 'backend'].includes(part)) {
            return part;
          }
        }
        return parts[parts.length - 1] || '';
      }
      return file.fileName.replace(/\.[^.]+$/, '');
    }

    // Find common meaningful directory
    const dirs = fileChanges.map(f => f.dirPath).filter(d => d);
    if (dirs.length === 0) return '';

    // Find common prefix
    const firstParts = dirs[0]!.split('/');
    const commonParts: string[] = [];

    for (let i = 0; i < firstParts.length; i++) {
      const part = firstParts[i];
      if (dirs.every(d => d.split('/')[i] === part)) {
        commonParts.push(part!);
      } else {
        break;
      }
    }

    // Return most meaningful common part
    for (let i = commonParts.length - 1; i >= 0; i--) {
      const part = commonParts[i];
      if (part && !['src', 'app', 'lib', 'frontend', 'backend'].includes(part)) {
        return part;
      }
    }

    return commonParts[commonParts.length - 1] || '';
  }

  private generateTitleDescription(analysis: DiffAnalysis, fileChanges: FileChange[]): string {
    // Style-specific descriptions
    if (analysis.mixins.length > 0) {
      if (analysis.mixins.length === 1) {
        return `add ${analysis.mixins[0]} mixin`;
      }
      return `add paginator styling mixins`;
    }

    if (analysis.mixinIncludes.length > 0 && fileChanges.every(f => f.category === 'style')) {
      const uniqueIncludes = [...new Set(analysis.mixinIncludes)];
      if (uniqueIncludes.length === 1) {
        return `apply ${uniqueIncludes[0]} mixin`;
      }
      return `apply styling mixins to components`;
    }

    // Components
    if (analysis.components.length > 0) {
      if (analysis.components.length === 1) {
        return `add ${analysis.components[0]} component`;
      }
      return `add ${analysis.components.length} components`;
    }

    // Hooks
    if (analysis.hooks.length > 0) {
      if (analysis.hooks.length === 1) {
        return `add ${analysis.hooks[0]} hook`;
      }
      return `add ${analysis.hooks.length} hooks`;
    }

    // Classes
    if (analysis.classes.length > 0) {
      if (analysis.classes.length === 1) {
        return `add ${analysis.classes[0]} class`;
      }
      return `add ${analysis.classes.length} classes`;
    }

    // File-based descriptions
    const added = fileChanges.filter(f => f.status === 'added');
    const modified = fileChanges.filter(f => f.status === 'modified');
    const deleted = fileChanges.filter(f => f.status === 'deleted');

    if (added.length > 0 && modified.length === 0 && deleted.length === 0) {
      if (added.length === 1) {
        return `add ${added[0]!.fileName}`;
      }
      const categories = [...new Set(added.map(f => f.category))];
      if (categories.length === 1 && categories[0] !== 'other') {
        return `add ${added.length} ${categories[0]} files`;
      }
      return `add ${added.length} files`;
    }

    if (modified.length > 0 && added.length === 0 && deleted.length === 0) {
      if (modified.length === 1) {
        return `update ${modified[0]!.fileName}`;
      }
      const categories = [...new Set(modified.map(f => f.category))];
      if (categories.length === 1 && categories[0] === 'style') {
        return `update component styles`;
      }
      return `update ${modified.length} files`;
    }

    if (deleted.length > 0 && added.length === 0 && modified.length === 0) {
      if (deleted.length === 1) {
        return `remove ${deleted[0]!.fileName}`;
      }
      return `remove ${deleted.length} files`;
    }

    // Mixed changes
    if (added.length > 0 && modified.length > 0) {
      if (added.length === 1 && added[0]!.category === 'style') {
        return `add ${added[0]!.fileName} and update styles`;
      }
    }

    return 'update files';
  }

  private generateDescription(analysis: DiffAnalysis, changes: GitChanges, projectInfo: ProjectInfo): string {
    const lines: string[] = [];
    const { fileChanges } = analysis;

    // Special handling for initial commits
    if (projectInfo.isInitialCommit) {
      return this.generateInitialCommitDescription(projectInfo, fileChanges);
    }

    // Generate narrative description based on what was done
    const narrative = this.generateNarrative(analysis, fileChanges, projectInfo);
    if (narrative) {
      lines.push(narrative);
      lines.push('');
    }

    // Technical details
    const details: string[] = [];

    if (analysis.mixins.length > 0) {
      details.push(`New mixins: ${analysis.mixins.join(', ')}`);
    }

    if (analysis.mixinIncludes.length > 0) {
      const uniqueIncludes = [...new Set(analysis.mixinIncludes)];
      details.push(`Applied mixins: ${uniqueIncludes.join(', ')}`);
    }

    if (analysis.components.length > 0) {
      details.push(`Components: ${analysis.components.join(', ')}`);
    }

    if (analysis.classes.length > 0) {
      details.push(`Classes: ${analysis.classes.join(', ')}`);
    }

    if (analysis.interfaces.length > 0) {
      details.push(`Interfaces: ${analysis.interfaces.join(', ')}`);
    }

    if (analysis.functions.length > 0 && analysis.components.length === 0) {
      const funcs = analysis.functions.slice(0, 5);
      details.push(`Functions: ${funcs.join(', ')}${analysis.functions.length > 5 ? ` (+${analysis.functions.length - 5} more)` : ''}`);
    }

    if (details.length > 0) {
      lines.push(...details);
      lines.push('');
    }

    // File changes
    const added = fileChanges.filter(f => f.status === 'added');
    const modified = fileChanges.filter(f => f.status === 'modified');
    const deleted = fileChanges.filter(f => f.status === 'deleted');

    const fileLines: string[] = [];
    if (added.length > 0) {
      fileLines.push(`Added: ${added.map(f => f.fileName).join(', ')}`);
    }
    if (modified.length > 0) {
      fileLines.push(`Modified: ${modified.map(f => f.fileName).join(', ')}`);
    }
    if (deleted.length > 0) {
      fileLines.push(`Removed: ${deleted.map(f => f.fileName).join(', ')}`);
    }

    if (fileLines.length > 0) {
      lines.push(...fileLines);
    }

    return lines.join('\n').trim();
  }

  private generateInitialCommitDescription(projectInfo: ProjectInfo, fileChanges: FileChange[]): string {
    const lines: string[] = [];

    // Project overview
    if (projectInfo.description) {
      lines.push(projectInfo.description);
      lines.push('');
    }

    // Project details
    const projectDesc = this.projectAnalyzer.generateProjectDescription(projectInfo);
    if (projectDesc) {
      lines.push(`This is a ${projectDesc}.`);
      lines.push('');
    }

    // Features
    if (projectInfo.features.length > 0) {
      lines.push('Features:');
      for (const feature of projectInfo.features) {
        lines.push(`- ${feature}`);
      }
      lines.push('');
    }

    // Project structure
    const categories = this.categorizeFiles(fileChanges);
    if (Object.keys(categories).length > 0) {
      lines.push('Project structure:');
      for (const [category, files] of Object.entries(categories)) {
        lines.push(`- ${category}: ${files.length} file${files.length > 1 ? 's' : ''}`);
      }
    }

    // Version info
    if (projectInfo.version) {
      lines.push('');
      lines.push(`Version: ${projectInfo.version}`);
    }

    return lines.join('\n').trim();
  }

  private categorizeFiles(fileChanges: FileChange[]): Record<string, FileChange[]> {
    const categories: Record<string, FileChange[]> = {};

    for (const file of fileChanges) {
      let cat: string;
      switch (file.category) {
        case 'source':
        case 'component':
        case 'hook':
        case 'utility':
        case 'service':
          cat = 'Source code';
          break;
        case 'style':
          cat = 'Styles';
          break;
        case 'test':
          cat = 'Tests';
          break;
        case 'docs':
          cat = 'Documentation';
          break;
        case 'config':
          cat = 'Configuration';
          break;
        default:
          cat = 'Other';
      }

      if (!categories[cat]) {
        categories[cat] = [];
      }
      categories[cat]!.push(file);
    }

    return categories;
  }

  private generateNarrative(analysis: DiffAnalysis, fileChanges: FileChange[], projectInfo: ProjectInfo): string {
    const added = fileChanges.filter(f => f.status === 'added');
    const modified = fileChanges.filter(f => f.status === 'modified');
    const styleFiles = fileChanges.filter(f => f.category === 'style');

    // Style-focused narrative
    if (analysis.mixins.length > 0 && styleFiles.length > 0) {
      const mixinNames = analysis.mixins.join(', ');
      const modifiedComponents = modified
        .filter(f => f.category === 'style')
        .map(f => f.fileName.replace('.component.scss', '').replace('.scss', ''));

      if (modifiedComponents.length > 0) {
        return `Create reusable ${mixinNames} mixin${analysis.mixins.length > 1 ? 's' : ''} for consistent paginator styling across components. Apply the new mixin${analysis.mixins.length > 1 ? 's' : ''} to ${modifiedComponents.join(', ')} to standardize the pagination appearance.`;
      }
      return `Create reusable ${mixinNames} mixin${analysis.mixins.length > 1 ? 's' : ''} for consistent styling across the application.`;
    }

    // Style updates narrative
    if (analysis.mixinIncludes.length > 0 && modified.length > 0) {
      const uniqueIncludes = [...new Set(analysis.mixinIncludes)];
      const componentNames = modified
        .filter(f => f.fileName.includes('.component.'))
        .map(f => f.fileName.replace('.component.scss', ''));

      if (componentNames.length > 0) {
        return `Refactor ${componentNames.join(', ')} component styles to use ${uniqueIncludes.join(', ')} mixin${uniqueIncludes.length > 1 ? 's' : ''} for better code reuse and consistency.`;
      }
    }

    // Component narrative
    if (analysis.components.length > 0) {
      return `Add ${analysis.components.join(', ')} component${analysis.components.length > 1 ? 's' : ''} to extend application functionality.`;
    }

    // Class narrative
    if (analysis.classes.length > 0) {
      return `Implement ${analysis.classes.join(', ')} class${analysis.classes.length > 1 ? 'es' : ''} to support new features.`;
    }

    // Generic narrative for file changes
    if (added.length > 0 && modified.length === 0) {
      return `Add new ${this.describeFileTypes(added)} to the project.`;
    }

    if (modified.length > 0 && added.length === 0) {
      return `Update existing ${this.describeFileTypes(modified)} to improve functionality.`;
    }

    return '';
  }

  private describeFileTypes(files: FileChange[]): string {
    const categories = [...new Set(files.map(f => f.category))];

    if (categories.length === 1) {
      const cat = categories[0]!;
      const count = files.length;
      switch (cat) {
        case 'style': return count === 1 ? 'stylesheet' : 'stylesheets';
        case 'component': return count === 1 ? 'component' : 'components';
        case 'test': return count === 1 ? 'test file' : 'test files';
        case 'docs': return 'documentation';
        case 'config': return 'configuration';
        default: return count === 1 ? 'file' : 'files';
      }
    }

    return 'files';
  }

  getConfig(): StarCoderConfig {
    return { ...this.config };
  }
}

// Types for analysis
interface DiffAnalysis {
  functions: string[];
  classes: string[];
  interfaces: string[];
  types: string[];
  imports: string[];
  mixins: string[];
  mixinIncludes: string[];
  scssVariables: string[];
  cssClasses: string[];
  components: string[];
  hooks: string[];
  tests: string[];
  hasErrorHandling: boolean;
  addedLines: number;
  removedLines: number;
  fileChanges: FileChange[];
}

type FileCategory = 'component' | 'hook' | 'utility' | 'service' | 'test' | 'style' | 'docs' | 'config' | 'source' | 'other';

interface FileChange {
  file: string;
  fileName: string;
  dirPath: string;
  ext: string;
  status: string;
  additions: number;
  deletions: number;
  category: FileCategory;
}
