import { apiClient } from '@/lib/api-client';
import type { Profile } from '../types/profile-types';

export const profileApi = {
  getProfile: (id: string) => apiClient.get<Profile>(`/profiles/${id}`),
};
