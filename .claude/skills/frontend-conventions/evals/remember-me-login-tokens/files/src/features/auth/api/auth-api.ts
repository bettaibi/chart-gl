import { apiClient } from '@/lib/api-client';
import type { LoginResponse } from '../types/auth-types';

export const authApi = {
  login: (payload: { email: string; password: string }) => apiClient.post<LoginResponse>('/auth/login', payload),
};
