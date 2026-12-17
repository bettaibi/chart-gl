# dandy-ui + Tailwind

## Contents

- [What it is](#what-it-is)
- [Installation](#installation)
- [Dark mode](#dark-mode)
- [Rule: verify props before you use them](#rule-verify-props-before-you-use-them)
- [Component inventory](#component-inventory)
- [Verified component APIs](#verified-component-apis)
- [Composing with Tailwind](#composing-with-tailwind)
- [Tailwind conventions](#tailwind-conventions)
- [Docs URL map](#docs-url-map)

## What it is

dandy-ui is the default UI library for this team's React apps: a mobile-first
component library built on **Tailwind CSS v4**, with a minimal runtime and
WCAG 2.1 AA as a baseline. Reach for it before hand-rolling a button, input,
dialog, table, or anything else it already ships.

Use something else only when the user names a different library, the repo is
already committed to one, or dandy-ui genuinely has no equivalent.

- Docs: https://dandy-ui-indol.vercel.app/docs
- Package: https://www.npmjs.com/package/dandy-ui

## Installation

```bash
npm install dandy-ui
```

Peer dependencies: **React 18 or 19**, **React DOM**, **Tailwind CSS v4+**.

Import the stylesheets at the application entry point:

```ts
import 'dandy-ui/base.css';
import 'dandy-ui/theme.css';
```

Point Tailwind at the package so its classes survive the content scan — without
`@source`, components render unstyled in production:

```css
/* src/styles/globals.css */
@import 'tailwindcss';
@source '../node_modules/dandy-ui';
```

Adjust the relative path to wherever your CSS file sits.

A few components bring their own Radix peer dependency, installed separately:

```bash
npm install @radix-ui/react-select   # Select
npm install @radix-ui/react-dialog   # Dialog
```

When a component doesn't render and the console mentions a missing module,
check for a peer dep on its docs page.

## Dark mode

Wrap the app in `ThemeProvider`, and render `ThemeScript` in `<head>` so the
theme is applied before first paint instead of flashing:

```tsx
import { ThemeProvider, ThemeScript } from 'dandy-ui';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
```

`suppressHydrationWarning` on `<html>` is required: the script mutates the
document before React hydrates, and without it React logs a mismatch.

In a Vite SPA there's no layout to render `ThemeScript` into, and an inline
`<script>` in `index.html` is blocked by the CSP (`security.md`). Put the
pre-paint logic — same storage key and fallback as `ThemeScript` — in
`public/theme-init.js` and load it with a classic, blocking
`<script src="/theme-init.js"></script>` in `<head>`.

## Rule: verify props before you use them

dandy-ui's API is not guessable, and it differs from the libraries it
superficially resembles. `Button` takes `appearance` *and* `variant`, where
shadcn/ui and MUI would use one. Slots are `leftSlot` / `rightSlot`, not
`startIcon` / `icon`. `Select` is a Radix-style compound component with
`onValueChange`, not a `<select>` with `onChange`.

An invented prop doesn't error — React drops unknown props on a component, so
the code compiles, renders, and quietly ignores what you asked for.

So: **use the verified APIs below, and for anything not listed, fetch the
component's docs page** (URL map at the end) before writing the JSX. That costs
one request and saves a debugging session.

## Component inventory

**Layout** — Container, Flex, Grid, Section, Paper, Table
**Typography** — Text, Heading, Hint, Divider, Code, Kbd
**Core / interactive** — Button, IconButton, Input, NumberInput, TextArea,
FileInput, Select, CheckBox, Radio, Switch, Slider, Label, Chips, Rating,
Accordion, Avatar, AvatarGroup, Badge, Icon, AspectRatio, ScrollShadow, Dialog,
Popover, InfoTip
**Feedback** — Alert, CircularProgress, ProgressBar, Spinner, Skeleton, Snackbar
**Extra** — InputOTP, Drawer, DatePicker, DateRangePicker, MultiDatePicker,
MultiSelect, SidebarLayout, MarkdownViewer
**Utilities** — date, number, input/display, validation, async helpers, and hooks

Everything imports from the package root: `import { Button, Input } from 'dandy-ui'`.

## Verified component APIs

These four are confirmed against the docs. Treat everything else as
fetch-before-use.

### Button

```tsx
import { Button } from 'dandy-ui';
```

| Prop | Type | Default |
|---|---|---|
| `appearance` | `'filled' \| 'outlined'` | `'filled'` |
| `variant` | `'primary' \| 'secondary' \| 'ghost' \| 'success' \| 'warning' \| 'error' \| 'info'` | `'primary'` |
| `size` | `'sm' \| 'md' \| 'lg'` | `'md'` |
| `rounded` | `'sm' \| 'md' \| 'lg' \| 'full' \| 'none'` | theme default |
| `loading` | `boolean` | `false` — shows a spinner and disables the button |
| `leftSlot` / `rightSlot` | `React.ReactNode` | — |
| `disabled` | `boolean` | `false` |
| `className` | `string` | — |

Plus the standard button attributes (`onClick`, `type`, `form`, …).

```tsx
<Button>Click me</Button>
<Button appearance="outlined" variant="secondary">Cancel</Button>
<Button size="lg" leftSlot={<PlusIcon />}>Add item</Button>
<Button loading>Saving…</Button>
```

Note the two axes: `appearance` is filled vs outlined, `variant` is the colour
role. A destructive outlined button is
`<Button appearance="outlined" variant="error">`.

### Input

```tsx
import { Input } from 'dandy-ui';
```

| Prop | Type | Default |
|---|---|---|
| `variant` | `'default' \| 'success' \| 'error' \| 'warning' \| 'info'` | `'default'` |
| `size` | `'sm' \| 'md' \| 'lg'` | `'md'` (32 / 40 / 48px) |
| `rounded` | `'sm' \| 'md' \| 'lg' \| 'xl' \| 'full' \| 'none'` | — |
| `errorMessage` | `string` | — shown in a tooltip on hover |
| `leftSlot` / `rightSlot` | `React.ReactNode` | — |
| `disabled`, `readOnly` | `boolean` | `false` |
| `className` | `string` | — |

Inherits all standard input attributes, and **forwards its ref** — so
`{...register('email')}` from React Hook Form works directly.

```tsx
<Input placeholder="Enter your email" />
<Input placeholder="Search…" leftSlot={<SearchIcon />} />
<Input type="password" rightSlot={<EyeIcon />} />
<Input variant="error" errorMessage="Please enter a valid email" />
```

`errorMessage` only appears on hover, so it isn't sufficient on its own. Pair
`variant="error"` with visible text below the field (see `forms.md`).

### Select

```tsx
import { Select } from 'dandy-ui';
```

Requires `@radix-ui/react-select`. Compound component — there is no `options`
prop.

**Root:** `value`, `defaultValue`, `onValueChange: (value: string) => void`,
`variant` (same five as Input), `disabled`, `required`, `name`, `open`,
`defaultOpen`, `onOpenChange`.
**`Select.Trigger`:** `size` (`'sm' | 'md' | 'lg'`, default `'md'`), `leftSlot`,
`rounded`, `className`.
**`Select.Content`:** `position` (`'item-aligned' | 'popper'`, default
`'popper'`), `sideOffset` (default `4`), `rounded`, `className`.
**`Select.Item`:** `value` (required), `disabled`, `variant`, `className`.
**`Select.Value`:** `placeholder`.

```tsx
const [fruit, setFruit] = useState('apple');

<Select value={fruit} onValueChange={setFruit}>
  <Select.Trigger className="w-64">
    <Select.Value placeholder="Select a fruit" />
  </Select.Trigger>
  <Select.Content>
    <Select.Item value="apple">Apple</Select.Item>
    <Select.Item value="banana">Banana</Select.Item>
  </Select.Content>
</Select>
```

Values are strings. Numeric ids need converting on the way in and out.

### Dialog

```tsx
import { Dialog } from 'dandy-ui';
```

Requires `@radix-ui/react-dialog`. Subcomponents: `Dialog.Trigger`,
`Dialog.Overlay`, `Dialog.Content`, `Dialog.Header`, `Dialog.Title`,
`Dialog.Description`, `Dialog.Footer`, `Dialog.Close`.

`Dialog.Content` props:

| Prop | Type | Default |
|---|---|---|
| `size` | `'auto' \| 'xs' \| 'sm' \| 'md' \| 'lg' \| 'xl'` | `'md'` |
| `backdropExit` | `boolean` | `true` |
| `overlay` | `'blur' \| 'transparent' \| 'none'` | `'blur'` |
| `placement` | `'centered' \| 'top'` | `'centered'` |
| `animate` | `'fadeIn' \| 'slideIn'` | `'fadeIn'` |
| `fullscreen` | `'mobile-only' \| 'desktop-only' \| 'always'` | — |
| `rounded` | `'sm' \| 'md' \| 'lg' \| 'xl'` | — |

```tsx
<Dialog>
  <Dialog.Trigger asChild>
    <Button>Delete user</Button>
  </Dialog.Trigger>
  <Dialog.Content size="sm">
    <Dialog.Header>
      <Dialog.Title>Delete user</Dialog.Title>
      <Dialog.Description>This cannot be undone.</Dialog.Description>
    </Dialog.Header>
    <Dialog.Footer>
      <Dialog.Close asChild>
        <Button appearance="outlined" variant="secondary">Cancel</Button>
      </Dialog.Close>
      <Button variant="error" onClick={handleDelete}>Delete</Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog>
```

`asChild` on `Trigger` and `Close` merges the behaviour onto your own element
instead of rendering an extra button — use it whenever you pass a `Button`.

For a controlled dialog, pass `open` / `onOpenChange` on the root and drop the
`Trigger`.

## Composing with Tailwind

Adjust layout, width, and spacing through `className`; don't fork a component
to change its margin.

```tsx
<Button className="w-full sm:w-auto">Submit</Button>
<Paper className="flex flex-col gap-4 p-6">…</Paper>
```

Where your class collides with one the component already sets, later-defined
CSS wins by source order, not by which class you wrote — which is unpredictable.
If the repo has a `cn()` helper (`clsx` + `tailwind-merge`), use it so
conflicting utilities resolve in your favour:

```ts
// src/shared/utils/cn.ts
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
```

For your own components with more than two or three visual variants, `cva`
(class-variance-authority) keeps the variant table readable — but don't reach
for it to hold two classes.

## Tailwind conventions

- **No `tw-` prefix.** Older docs in this repo show `tw-flex`, `tw-p-4`; that's
  a legacy configuration. Write `flex`, `p-4` unless `package.json`'s Tailwind
  config actually sets a prefix.
- **Mobile-first.** Unprefixed utilities are the small-screen case; add `sm:`,
  `md:`, `lg:` to widen.
- **Dark mode via `dark:`**, driven by the `ThemeProvider` above. Prefer
  dandy-ui's semantic components over hardcoding `bg-white dark:bg-gray-900` on
  every surface.
- **Keep class lists in the JSX.** Conditional classes go through a ternary or
  `cn()`, not string concatenation that can produce partial class names —
  Tailwind's scanner only sees complete literals, so `` `text-${color}-600` ``
  gets stripped from the build.
- **No styled-components, no CSS-in-JS.** A `.css` file is acceptable for
  genuine one-offs like keyframes.

## Docs URL map

Base: `https://dandy-ui-indol.vercel.app`

| Component | Path |
|---|---|
| Button | `/docs/core/Button` |
| Input | `/docs/core/Input` |
| Select | `/docs/core/Select-component` ← note the suffix |
| TextArea | `/docs/core/TextArea` |
| CheckBox | `/docs/core/CheckBox` |
| Radio | `/docs/core/Radio` |
| Switch | `/docs/core/Switch` |
| Dialog | `/docs/core/Dialog` |
| MultiSelect | `/docs/extra/MultiSelect` |
| DatePicker | `/docs/extra/DatePicker` |
| Drawer | `/docs/extra/Drawer` |
| Table | `/docs/layout/Table` |
| Alert | `/docs/feedbacks/Alert` |
| Snackbar | `/docs/feedbacks/Snackbar` |
| Hooks | `/docs/utils/Hooks` |
| Utilities index | `/docs/utils` |
| Installation | `/docs/getting-started/installation` |

Anything not listed follows `/docs/<category>/<ComponentName>` with the
component's exact casing, where category is one of `layout`, `typography`,
`core`, `feedbacks`, `extra`, `utils`. If a path 404s, load `/docs` and read the
sidebar rather than guessing again.
