import { simpleGit, SimpleGit } from 'simple-git';

export interface StagedFile {
  file: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface GitChanges {
  staged: StagedFile[];
  diff: string;
  summary: {
    totalAdditions: number;
    totalDeletions: number;
    filesChanged: number;
  };
}

export interface UnstagedChanges {
  modified: string[];
  untracked: string[];
  deleted: string[];
}

export class GitService {
  private git: SimpleGit;
  private workingDir: string;

  constructor(workingDir: string = process.cwd()) {
    this.workingDir = workingDir;
    this.git = simpleGit(workingDir);
  }

  async isGitRepo(): Promise<boolean> {
    try {
      await this.git.revparse(['--is-inside-work-tree']);
      return true;
    } catch {
      return false;
    }
  }

  async getUnstagedChanges(): Promise<UnstagedChanges> {
    const status = await this.git.status();

    return {
      modified: status.modified.filter(f => !status.staged.includes(f)),
      untracked: status.not_added,
      deleted: status.deleted.filter(f => !status.staged.includes(f)),
    };
  }

  async hasUnstagedChanges(): Promise<boolean> {
    const unstaged = await this.getUnstagedChanges();
    return unstaged.modified.length > 0 ||
           unstaged.untracked.length > 0 ||
           unstaged.deleted.length > 0;
  }

  async hasStagedChanges(): Promise<boolean> {
    const status = await this.git.status();
    return status.staged.length > 0;
  }

  async stageFiles(files: string[]): Promise<void> {
    if (files.length > 0) {
      await this.git.add(files);
    }
  }

  async stageAll(): Promise<void> {
    await this.git.add('-A');
  }

  async getStagedChanges(): Promise<GitChanges> {
    const status = await this.git.status();

    if (status.staged.length === 0) {
      throw new Error('No hay archivos en staging. Usa "git add" primero.');
    }

    // Get detailed diff for staged files
    const diffOutput = await this.git.diff(['--cached', '--stat']);
    const fullDiff = await this.git.diff(['--cached']);

    // Parse staged files with their status
    const staged: StagedFile[] = [];
    let totalAdditions = 0;
    let totalDeletions = 0;

    for (const file of status.staged) {
      const fileDiff = await this.git.diff(['--cached', '--numstat', '--', file]);
      const [additions, deletions] = this.parseNumstat(fileDiff);

      staged.push({
        file,
        status: this.getFileStatus(status, file),
        additions,
        deletions,
      });

      totalAdditions += additions;
      totalDeletions += deletions;
    }

    return {
      staged,
      diff: fullDiff,
      summary: {
        totalAdditions,
        totalDeletions,
        filesChanged: staged.length,
      },
    };
  }

  private parseNumstat(numstat: string): [number, number] {
    const lines = numstat.trim().split('\n');
    let additions = 0;
    let deletions = 0;

    for (const line of lines) {
      const parts = line.split('\t');
      if (parts.length >= 2) {
        const add = parseInt(parts[0], 10);
        const del = parseInt(parts[1], 10);
        if (!isNaN(add)) additions += add;
        if (!isNaN(del)) deletions += del;
      }
    }

    return [additions, deletions];
  }

  private getFileStatus(status: any, file: string): string {
    if (status.created.includes(file)) return 'added';
    if (status.deleted.includes(file)) return 'deleted';
    if (status.renamed.some((r: any) => r.to === file)) return 'renamed';
    return 'modified';
  }

  async commit(message: string, description?: string): Promise<string> {
    const fullMessage = description
      ? `${message}\n\n${description}`
      : message;

    const result = await this.git.commit(fullMessage);
    return result.commit;
  }

  async getRecentCommits(count: number = 5): Promise<string[]> {
    try {
      const log = await this.git.log({ maxCount: count });
      return log.all.map(commit => commit.message.split('\n')[0]);
    } catch {
      return [];
    }
  }

  async getCurrentBranch(): Promise<string> {
    const branch = await this.git.revparse(['--abbrev-ref', 'HEAD']);
    return branch.trim();
  }
}
