import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(readFileSync(join(here, 'src/design/tokens.json'), 'utf8'));

/** colour name -> hex */
const colors = Object.fromEntries(
  Object.entries(tokens.color).map(([k, v]) => [k, v.value])
);

/** type scale name -> [size, {lineHeight, fontWeight, letterSpacing}] */
const fontSizes = Object.fromEntries(
  Object.entries(tokens.typography)
    .filter(([, v]) => typeof v === 'object' && v !== null && 'size' in v)
    .map(([k, t]) => [
      k,
      [t.size, { lineHeight: t.lineHeight, fontWeight: String(t.weight), letterSpacing: t.tracking }],
    ])
);

const spacing = Object.fromEntries(
  Object.entries(tokens.space).filter(([k]) => k !== 'note')
);

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors,
      spacing,
      borderRadius: tokens.radius,
      fontSize: fontSizes,
      screens: {
        sm: tokens.breakpoint.sm,
        md: tokens.breakpoint.md,
        lg: tokens.breakpoint.lg,
        xl: tokens.breakpoint.xl,
      },
      transitionTimingFunction: { token: tokens.motion.easing },
      transitionDuration: { fast: tokens.motion.fast, base: tokens.motion.base },
    },
  },
  plugins: [],
};
