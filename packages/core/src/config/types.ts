/** The package managers `--pm` accepts. */
export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

/** Everything `core` needs to generate a project, after flags, prompts and a config file are merged. */
export interface ScaffoldOptions {
  /** The name of the new project, also used for its folder when `targetDir` is derived from it. */
  projectName: string;
  /** The folder to generate into. */
  targetDir: string;
  /** The id of the blueprint (product type) to build from. */
  blueprint: string;
  /** The chosen module for each slot, such as `{ payments: 'payments-paystack' }`. */
  slots: Record<string, string>;
  /** Module ids to add on top of the blueprint's defaults and slot choices. */
  extraModules: string[];
  /** Answers to the blueprint's questions, keyed by question id. */
  answers: Record<string, unknown>;
  /** The package manager used for installing and for the generated scripts. */
  pm: PackageManager;
  /** Run the package manager's install after writing files. */
  install: boolean;
  /** Run `git init` after writing files. */
  git: boolean;
  /** Generate the Turborepo monorepo layout. */
  monorepo: boolean;
  /** Accept defaults and skip prompts and confirmation. */
  yes: boolean;
  /** Plan and preview only; write nothing to disk. */
  dryRun: boolean;
}