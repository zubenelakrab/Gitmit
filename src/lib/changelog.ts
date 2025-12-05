import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';

export interface ChangelogEntry {
  date: string;
  time?: string;
  title: string;
  description?: string;
  hash?: string;
}

export interface ChangelogOptions {
  outputDir?: string;
  filename?: string;
}

const DEFAULT_CHANGELOG_NAME = 'CHANGELOG.md';

export class ChangelogService {
  private outputPath: string;

  constructor(options: ChangelogOptions = {}) {
    const dir = options.outputDir || process.cwd();
    const filename = options.filename || DEFAULT_CHANGELOG_NAME;
    this.outputPath = join(dir, filename);

    // Ensure directory exists
    const dirPath = dirname(this.outputPath);
    if (!existsSync(dirPath)) {
      mkdirSync(dirPath, { recursive: true });
    }
  }

  /**
   * Add a new entry to the changelog
   */
  addEntry(entry: ChangelogEntry): void {
    const existingContent = this.readChangelog();
    const newEntry = this.formatEntry(entry);
    const updatedContent = this.insertEntry(existingContent, newEntry);
    this.writeChangelog(updatedContent);
  }

  /**
   * Read existing changelog or return default template
   */
  private readChangelog(): string {
    if (existsSync(this.outputPath)) {
      return readFileSync(this.outputPath, 'utf-8');
    }
    return this.getDefaultTemplate();
  }

  /**
   * Write changelog to file
   */
  private writeChangelog(content: string): void {
    writeFileSync(this.outputPath, content, 'utf-8');
  }

  /**
   * Format a changelog entry
   */
  private formatEntry(entry: ChangelogEntry): string {
    const lines: string[] = [];

    // Format: ### [title] - YYYY-MM-DD HH:MM
    const timestamp = entry.time ? `${entry.date} ${entry.time}` : entry.date;
    lines.push(`### ${entry.title} - ${timestamp}`);
    lines.push('');

    if (entry.description) {
      // Split description into lines and format as list items or paragraphs
      const descLines = entry.description.split('\n').filter(l => l.trim());

      for (const line of descLines) {
        // If line starts with "- " keep it, otherwise add it
        if (line.startsWith('- ') || line.startsWith('* ')) {
          lines.push(line);
        } else if (line.includes(':')) {
          // Headers like "Features:", "Added:", etc.
          lines.push('');
          lines.push(`**${line}**`);
        } else {
          lines.push(`- ${line}`);
        }
      }
    }

    if (entry.hash) {
      lines.push('');
      lines.push(`_Commit: ${entry.hash}_`);
    }

    lines.push('');
    return lines.join('\n');
  }

  /**
   * Insert new entry after the header
   */
  private insertEntry(existingContent: string, newEntry: string): string {
    const lines = existingContent.split('\n');
    const insertIndex = this.findInsertPosition(lines);

    // Insert new entry
    lines.splice(insertIndex, 0, newEntry);

    return lines.join('\n');
  }

  /**
   * Find position to insert new entry (after header/separator, before existing entries)
   */
  private findInsertPosition(lines: string[]): number {
    // Look for separator line (---) first
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (line === '---') {
        // Insert after separator and any blank lines
        let j = i + 1;
        while (j < lines.length && lines[j]!.trim() === '') {
          j++;
        }
        return j;
      }
    }

    // Find the first "## " or "### " after the title
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      // Skip the main title
      if (line.startsWith('# ')) continue;
      // Find first section
      if (line.startsWith('## ') || line.startsWith('### ')) {
        return i;
      }
    }

    // If no sections found, insert after blank lines following header
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.startsWith('# ')) {
        // Skip header and following blank lines
        let j = i + 1;
        while (j < lines.length && lines[j]!.trim() === '') {
          j++;
        }
        return j;
      }
    }
    return lines.length;
  }

  /**
   * Get default changelog template
   */
  private getDefaultTemplate(): string {
    return `# Changelog

All notable changes to this project will be documented in this file.

---

`;
  }

  /**
   * Get the output path
   */
  getOutputPath(): string {
    return this.outputPath;
  }
}
