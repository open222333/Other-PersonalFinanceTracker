import { api } from '@/api/client'
import { toSession, toUser } from '@/api/adapters'
import type { Session, User } from '@/api/types'

import { useAuth } from './store'

export async function login(username: string, password: string): Promise<Session> {
  const raw = await api.post<Record<string, unknown>>('/auth/login', { username, password })
  return toSession(raw, username)
}

export async function fetchMe(): Promise<User> {
  return toUser(await api.get<Record<string, unknown>>('/auth/me'))
}

/** 後端改密碼後舊 token 全部失效，回應帶新的 token 給目前這個裝置繼續使用 */
export async function changePassword(current_password: string, new_password: string): Promise<void> {
  const res = await api.post<{ access_token?: string } | undefined>('/auth/change-password', { current_password, new_password })
  if (res?.access_token) useAuth.setState({ token: res.access_token })
}
