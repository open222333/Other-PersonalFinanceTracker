/** 分頁列表回應（前端統一格式；後端格式不同時在 adapters.ts 轉換） */
export interface Paginated<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
}

export interface ListParams {
  page?: number
  pageSize?: number
  q?: string
  sort?: string
  order?: 'asc' | 'desc'
  [filter: string]: string | number | boolean | undefined
}

export interface User {
  id: string
  username: string
  name: string
  email?: string
  /** 全域角色：admin 只能管理會員帳號；帳本內的權限看帳本角色（features/ledgers） */
  role: 'admin' | 'member'
}

export interface Session {
  token: string
  refreshToken?: string
  user: User
}
