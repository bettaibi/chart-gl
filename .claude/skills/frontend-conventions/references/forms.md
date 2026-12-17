# Forms: React Hook Form + Zod

## Contents

- [The shape of every form](#the-shape-of-every-form)
- [Writing the schema](#writing-the-schema)
- [A complete form](#a-complete-form)
- [Uncontrolled inputs with register](#uncontrolled-inputs-with-register)
- [Controlled widgets with Controller](#controlled-widgets-with-controller)
- [Submitting through a mutation](#submitting-through-a-mutation)
- [Server-side validation errors](#server-side-validation-errors)
- [Reusable field wrappers](#reusable-field-wrappers)
- [Common mistakes](#common-mistakes)

## The shape of every form

One Zod schema is the single source of truth. It produces the TypeScript type
*and* the runtime validation, so the two can never drift — change the schema and
the compiler tells you every place that needs updating.

```
zod schema  →  z.infer<typeof schema>  →  useForm<FormValues>({ resolver: zodResolver(schema) })
```

React Hook Form keeps inputs uncontrolled, so typing in one field doesn't
re-render the whole form. That's why we don't hand-roll forms with `useState`
per field: it's more code, it re-renders more, and the validation ends up
duplicated between the UI and whatever the API expects.

Install: `react-hook-form`, `zod`, `@hookform/resolvers`.

## Writing the schema

Keep the schema next to the form, or in the feature's `types/` if more than one
form uses it. Give every rule a message — the default Zod strings are developer
text, not user text.

```ts
import { z } from 'zod';

export const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
  role: z.enum(['admin', 'user'], { message: 'Select a role' }),
  age: z.coerce.number().int().min(18, 'Must be 18 or older'),
  bio: z.string().max(500, 'Bio must be 500 characters or fewer').optional(),
});

export type CreateUserFormValues = z.infer<typeof createUserSchema>;
```

Notes that save debugging time:

- **Check the installed Zod major.** Zod 4 moved string formats to the top
  level — `z.email()`, `z.uuid()`, `z.url()` — and deprecated
  `z.string().email()`. Zod 3 only has the chained form. Match what's in
  `package.json`.
- **`z.coerce.number()`** for numeric inputs: DOM inputs hand you strings, and
  a plain `z.number()` will reject `"25"`.
- **Cross-field rules use `.refine`** with a `path`, so the error lands on the
  field the user must fix:

```ts
const changePasswordSchema = z
  .object({
    password: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });
```

## A complete form

```tsx
// src/features/user-management/components/create-user-form/create-user-form.tsx
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Input, Select, TextArea } from 'dandy-ui';
import { useCreateUser } from '../../api/use-users';

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email address'),
  role: z.enum(['admin', 'user'], { message: 'Select a role' }),
  bio: z.string().max(500, 'Bio must be 500 characters or fewer').optional(),
});

type CreateUserFormValues = z.infer<typeof createUserSchema>;

interface CreateUserFormProps {
  onSuccess: () => void;
  onCancel?: () => void;
}

export function CreateUserForm({ onSuccess, onCancel }: CreateUserFormProps) {
  const createUser = useCreateUser();

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateUserFormValues>({
    resolver: zodResolver(createUserSchema),
    defaultValues: { name: '', email: '', role: 'user', bio: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    await createUser.mutateAsync(values);
    onSuccess();
  });

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-1">
        <label htmlFor="name" className="text-sm font-medium">
          Name
        </label>
        <Input
          id="name"
          variant={errors.name ? 'error' : 'default'}
          aria-invalid={Boolean(errors.name)}
          {...register('name')}
        />
        {errors.name ? (
          <p className="text-sm text-red-600">{errors.name.message}</p>
        ) : null}
      </div>

      <div className="space-y-1">
        <label htmlFor="email" className="text-sm font-medium">
          Email
        </label>
        <Input
          id="email"
          type="email"
          variant={errors.email ? 'error' : 'default'}
          aria-invalid={Boolean(errors.email)}
          {...register('email')}
        />
        {errors.email ? (
          <p className="text-sm text-red-600">{errors.email.message}</p>
        ) : null}
      </div>

      <div className="space-y-1">
        <label className="text-sm font-medium">Role</label>
        <Controller
          name="role"
          control={control}
          render={({ field }) => (
            <Select
              value={field.value}
              onValueChange={field.onChange}
              variant={errors.role ? 'error' : 'default'}
            >
              <Select.Trigger className="w-full">
                <Select.Value placeholder="Select a role" />
              </Select.Trigger>
              <Select.Content>
                <Select.Item value="user">User</Select.Item>
                <Select.Item value="admin">Admin</Select.Item>
              </Select.Content>
            </Select>
          )}
        />
        {errors.role ? (
          <p className="text-sm text-red-600">{errors.role.message}</p>
        ) : null}
      </div>

      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button type="button" appearance="outlined" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" loading={isSubmitting}>
          Create user
        </Button>
      </div>
    </form>
  );
}
```

`noValidate` on the `<form>` turns off the browser's native bubbles so Zod's
messages are the only ones the user sees.

## Uncontrolled inputs with register

Anything that behaves like a native input — `Input`, `TextArea`, `CheckBox`,
`Radio`, and plain `<input>` / `<select>` — takes `{...register('field')}`.
dandy-ui forwards refs on these, which is exactly what `register` needs.

Spread `register` **last** so its `name`, `ref`, `onChange`, and `onBlur` aren't
clobbered by an earlier prop. If you need your own `onChange` too, pull it out:

```tsx
const { onChange, ...emailField } = register('email');

<Input
  {...emailField}
  onChange={(event) => {
    onChange(event);          // keep RHF in the loop
    setPreview(event.target.value);
  }}
/>
```

## Controlled widgets with Controller

Anything that doesn't emit a DOM change event needs `Controller`: dandy-ui's
`Select` (`onValueChange`), `MultiSelect`, `Switch`, `Slider`, `DatePicker`,
`Rating`, plus most third-party widgets.

The tell is the prop name. If the component calls back with a *value* rather
than an *event*, it's a `Controller` case.

```tsx
<Controller
  name="startDate"
  control={control}
  render={({ field, fieldState }) => (
    <DatePicker
      value={field.value}
      onChange={field.onChange}
      onBlur={field.onBlur}
      variant={fieldState.error ? 'error' : 'default'}
    />
  )}
/>
```

`fieldState` inside `render` is the local alternative to reaching into
`formState.errors` — either is fine, just be consistent within a form.

## Submitting through a mutation

The mutation owns the request; the form owns the input. Don't put `fetch` in a
submit handler.

```tsx
const createUser = useCreateUser();

const onSubmit = handleSubmit(async (values) => {
  await createUser.mutateAsync(values);
  onSuccess();
});
```

Use `isSubmitting` from `formState` for the button's loading state — it already
covers the awaited mutation, so a second `isPending` check is redundant.

If the mutation can fail in a way the user should see, surface it rather than
swallowing it:

```tsx
{createUser.isError ? (
  <Alert variant="error">{createUser.error.message}</Alert>
) : null}
```

## Server-side validation errors

When the API rejects with field-level errors (a 422), map them back onto the
form so they appear under the right inputs:

```tsx
import { ApiError } from '@/lib/api-client';

const onSubmit = handleSubmit(async (values) => {
  try {
    await createUser.mutateAsync(values);
    onSuccess();
  } catch (error) {
    if (error instanceof ApiError && error.status === 422) {
      const details = (error.data as { details?: Record<string, string> })?.details ?? {};
      Object.entries(details).forEach(([field, message]) => {
        setError(field as keyof CreateUserFormValues, { type: 'server', message });
      });
      return;
    }
    setError('root', { message: 'Something went wrong. Please try again.' });
  }
});
```

Render `errors.root?.message` at the top of the form for the non-field case.

## Reusable field wrappers

Once a form has more than a handful of fields, the label/input/error triplet is
worth extracting — but keep it a thin presentational component, not a form
framework of its own:

```tsx
interface FormFieldProps {
  label: string;
  htmlFor: string;
  error?: string;
  children: React.ReactNode;
}

export function FormField({ label, htmlFor, error, children }: FormFieldProps) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
    </div>
  );
}
```

Put it in the feature's `components/` first; move it to `shared/components/`
when a second feature needs it.

## Common mistakes

- **`useState` per field plus hand-written validation.** That's the thing RHF +
  Zod replaces. If you find yourself writing a `validateForm()` function, stop.
- **A second type next to the schema.** Always `z.infer`, never a parallel
  `interface CreateUserFormValues`. They will drift.
- **No `defaultValues`.** Without them, fields start `undefined` and flip from
  uncontrolled to controlled, which React warns about and which breaks `reset()`.
- **Spreading `register` before your own handlers**, silently discarding RHF's.
- **`register` on a `Select`.** It won't fire; the field stays empty and the
  only symptom is a validation error that won't go away. Use `Controller`.
- **A label with no `htmlFor`.** Clicking the label should focus the input, and
  screen readers need the association.
- **Validating on every keystroke.** The default (`mode: 'onSubmit'`, then
  re-validate on change) is the right feel. `mode: 'onBlur'` is a reasonable
  alternative; `onChange` from the first render is noisy and hostile.
