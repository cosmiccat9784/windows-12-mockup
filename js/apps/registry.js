// @ts-check
import { explorerApp } from './explorer/app.js';
import { notepadApp } from './notepad/app.js';
import { terminalApp } from './terminal/app.js';
import { settingsApp } from './settings/app.js';
import { calculatorApp } from './calculator/app.js';

/** Every bundled application, in launcher order. */
export const apps = [
  explorerApp,
  notepadApp,
  terminalApp,
  settingsApp,
  calculatorApp,
];
