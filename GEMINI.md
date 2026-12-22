---
description: Maga App official UI theme color palette (Neutral Obsidian Dark & Crisp Daylight) and coding/commenting rules
---

# Maga App — Saved UI Color Palette & Theme Tokens

Use this approved color palette whenever designing, updating, or styling frontend UI components, themes, or prototypes for Maga App (both **Dark — Neutral Obsidian** and **Light — Crisp Daylight** modes).

## CSS Variables

```css
/* Dark Mode — Neutral Obsidian (Default) */
:root {
  --maga-bg: #09090B;            /* Main canvas */
  --maga-card: #121215;          /* Panels, cards & modals */
  --maga-input: #18181B;         /* Inputs, table headers & subtle fills */
  --maga-elevated: #1F1F24;      /* Elevated surfaces */
  --maga-border: #27272A;        /* Hairline dividers */
  --maga-border-strong: #3F3F46; /* Strong borders */

  --maga-text: #FAFAFA;          /* Primary headings & data */
  --maga-text-muted: #A1A1AA;    /* Labels & secondary text */
  --maga-text-subtle: #71717A;   /* Captions & helper text */

  --maga-accent: #2563EB;        /* Primary CTAs */
  --maga-accent-hover: #3B82F6;  /* Hover state */
  --maga-accent-soft: rgba(59, 130, 246, 0.12);
  --maga-accent-border: #3B82F6;

  --maga-success-bg: rgba(34, 197, 94, 0.12);
  --maga-success-text: #4ADE80;
  --maga-warning-bg: rgba(245, 158, 11, 0.12);
  --maga-warning-text: #FBBF24;
  --maga-danger-bg: rgba(239, 68, 68, 0.12);
  --maga-danger-text: #F87171;
}

/* Light Mode — Cool Soft Slate (Eye-Care) */
[data-theme="light"] {
  --maga-bg: #E5EAF0;            /* Main canvas */
  --maga-card: #F4F6F9;          /* Panels, cards & modals */
  --maga-input: #E8EDF3;         /* Inputs, table headers & subtle fills */
  --maga-elevated: #DDE3EC;      /* Elevated surfaces */
  --maga-border: #CFD6E0;        /* Hairline dividers */
  --maga-border-strong: #B8C3D1; /* Strong borders */

  --maga-text: #0F172A;          /* Primary headings & data */
  --maga-text-muted: #475569;    /* Labels & secondary text */
  --maga-text-subtle: #64748B;   /* Captions & helper text */

  --maga-accent: #1D4ED8;        /* Primary CTAs */
  --maga-accent-hover: #1E40AF;  /* Hover state */
  --maga-accent-soft: #DBEAFE;
  --maga-accent-border: #2563EB;

  --maga-success-bg: #DCFCE7;
  --maga-success-text: #15803D;
  --maga-warning-bg: #FEF3C7;
  --maga-warning-text: #B45309;
  --maga-danger-bg: #FEE2E2;
  --maga-danger-text: #B91C1C;
}
```

## Surface & Component Conventions

- **Cards / Sections**: `var(--maga-card)` background, `1px` `var(--maga-border)` border, `rounded-2xl`.
- **Inputs / Secondary Controls**: `var(--maga-input)` background, `1px` `var(--maga-border)` border, `rounded-xl`.
- **Selected Chips / Active Pills**: `var(--maga-accent-soft)` background with `var(--maga-accent-border)` border and `var(--maga-text)` text.
- **Primary CTAs**: `var(--maga-accent)` background (`var(--maga-accent-hover)` on hover) with white (`#FFFFFF`) text.
- **Status Badges**: Pill badges (`rounded-full`) using the semantic `--maga-success-*`, `--maga-warning-*`, and `--maga-danger-*` pairs.
- **Sticky Headers**: Translucent `var(--maga-card)` (`85%` opacity) with `backdrop-blur-md` and bottom `var(--maga-border)`.
- **Theme Switcher Active Tab**: Dark mode `#27272A` bg / `#FAFAFA` text; Light mode `#FFFFFF` bg / `#0F172A` text.

## Coding & Commenting Rules

Always follow these rules before and while writing or modifying code:

- **Document non-obvious logic first**: Before implementing complex functions, business rules, or state/API flows, write a brief, clear comment explaining the **intent ("why")**, key **edge cases**, and **data/flow assumptions** so future agents and developers can understand it immediately without re-tracing everything.
- **Keep comments concise and high-signal**: Summarize what a block or function achieves and why it is done that way. Do **not** add noisy comments that just restate obvious syntax (e.g. `// loop through items`).
- **Keep comments updated**: Whenever existing logic changes, update or remove outdated comments in the same edit so comments never contradict the code.
