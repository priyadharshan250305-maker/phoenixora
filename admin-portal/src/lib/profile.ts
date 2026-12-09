import { User } from '@/types';
import { api } from '@/lib/api';

export async function loadAdminProfile(): Promise<User> {
  const { user } = await api.admin.me();
  if (user.role !== 'super_admin') {
    throw new Error('Super Admin authorization required.');
  }
  if (user.isSuspended) {
    throw new Error('This Super Admin account is suspended.');
  }
  return user;
}
