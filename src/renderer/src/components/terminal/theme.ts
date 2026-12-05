import type { ITheme } from '@xterm/xterm';

export const terminalTheme: ITheme = {
  background: '#03060E',
  foreground: '#ECEFF8',
  cursor: '#FF6EA0',
  cursorAccent: '#03060E',
  selectionBackground: 'rgba(255, 110, 160, 0.25)',
  // Hide the ruler outline while keeping Find markers visible. xterm rejects the `transparent` keyword.
  overviewRulerBorder: '#00000000',

  black: '#1A1F2E',
  red: '#F87171',
  green: '#4ADE80',
  yellow: '#FBBF24',
  blue: '#60A5FA',
  magenta: '#FF6EA0',
  cyan: '#67E8F9',
  white: '#CBD5E1',

  brightBlack: '#475569',
  brightRed: '#FCA5A5',
  brightGreen: '#86EFAC',
  brightYellow: '#FDE68A',
  brightBlue: '#93C5FD',
  brightMagenta: '#FFB0CB',
  brightCyan: '#A5F3FC',
  brightWhite: '#F1F5F9',
};
