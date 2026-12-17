import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Input } from 'dandy-ui';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { authApi } from '../../api/auth-api';

const loginSchema = z.object({
  email: z.email('Enter a valid email'),
  password: z.string().min(1, 'Enter your password'),
});

type LoginValues = z.infer<typeof loginSchema>;

export function LoginForm() {
  const { register, handleSubmit, formState } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const handleLogin = async (values: LoginValues) => {
    await authApi.login(values);
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit(handleLogin)}>
      <Input label="Email" type="email" {...register('email')} errorMessage={formState.errors.email?.message} />
      <Input label="Password" type="password" {...register('password')} errorMessage={formState.errors.password?.message} />
      <Button type="submit" isLoading={formState.isSubmitting}>
        Sign in
      </Button>
    </form>
  );
}
