/**
 * 伺服器端分頁 / 排序的資料表格（TanStack Table）
 * - 分頁、排序狀態來自 useListParams（網址），變更時呼叫 onParamsChange
 * - 欄位顯示設定存 localStorage（依 tableId）
 * - 載入中顯示骨架、錯誤顯示重試、無資料顯示空狀態
 * - 平板（< xl）預設隱藏 meta.hideBelowXl 的欄位；手機（< md）有 mobileView 時改用清單
 */
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import { EmptyState, ErrorState } from '@/components/common/states'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { ListParams } from '@/api/types'
import { BELOW_XL_QUERY, MOBILE_QUERY, useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'

import { DataTablePagination } from './pagination'
import './types'

interface Props<T> {
  tableId: string
  columns: ColumnDef<T>[]
  data: T[] | undefined
  total: number
  params: ListParams
  onParamsChange: (patch: Partial<ListParams>) => void
  getRowId: (row: T) => string
  isLoading?: boolean
  isFetching?: boolean
  error?: unknown
  onRetry?: () => void
  rowSelection?: RowSelectionState
  onRowSelectionChange?: (s: RowSelectionState) => void
  onRowClick?: (row: T) => void
  /** 表格上方工具列，可取得 table 實例（用於 ViewOptions） */
  toolbar?: (table: ReturnType<typeof useReactTable<T>>) => ReactNode
  empty?: ReactNode
  /** 手機（< md）改用清單顯示；傳入目前這一頁的資料 */
  mobileView?: (rows: T[]) => ReactNode
}

const columnsKey = (id: string) => `pft:table:${id}:columns`

function loadVisibility(id: string): VisibilityState {
  try {
    return JSON.parse(localStorage.getItem(columnsKey(id)) ?? localStorage.getItem(`table:${id}:columns`) ?? '{}')
  } catch {
    return {}
  }
}

export function DataTable<T>(props: Props<T>) {
  const { tableId, columns, data, total, params, onParamsChange, getRowId, isLoading, isFetching, error } = props
  const [visibility, setVisibility] = useState<VisibilityState>(() => loadVisibility(tableId))
  const [localSelection, setLocalSelection] = useState<RowSelectionState>({})
  const rowSelection = props.rowSelection ?? localSelection
  const setRowSelection = props.onRowSelectionChange ?? setLocalSelection

  useEffect(() => {
    try {
      localStorage.setItem(columnsKey(tableId), JSON.stringify(visibility))
      localStorage.removeItem(`table:${tableId}:columns`) // 舊鍵名
    } catch {
      /* ignore */
    }
  }, [tableId, visibility])

  // 平板預設隱藏次要欄位；使用者手動切換過（visibility 有該欄）就以使用者為準
  const belowXl = useMediaQuery(BELOW_XL_QUERY)
  const isMobile = useMediaQuery(MOBILE_QUERY)
  const columnVisibility = useMemo<VisibilityState>(() => {
    if (!belowXl) return visibility
    const defaults: VisibilityState = {}
    for (const c of columns) {
      const id = c.id ?? ('accessorKey' in c ? String(c.accessorKey) : undefined)
      if (id && c.meta?.hideBelowXl) defaults[id] = false
    }
    return { ...defaults, ...visibility }
  }, [belowXl, columns, visibility])

  const sorting: SortingState = params.sort ? [{ id: params.sort, desc: params.order !== 'asc' }] : []
  const pageSize = params.pageSize ?? 10

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table 與 React Compiler 的已知限制，不影響使用
  const table = useReactTable<T>({
    data: data ?? [],
    columns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    rowCount: total,
    state: { sorting, columnVisibility, rowSelection, pagination: { pageIndex: (params.page ?? 1) - 1, pageSize } },
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater
      onParamsChange(next[0] ? { sort: next[0].id, order: next[0].desc ? 'desc' : 'asc' } : { sort: undefined, order: undefined })
    },
    onColumnVisibilityChange: (updater) => setVisibility(typeof updater === 'function' ? updater(columnVisibility) : updater),
    onRowSelectionChange: (updater) => setRowSelection(typeof updater === 'function' ? updater(rowSelection) : updater),
    enableRowSelection: true,
  })

  const colCount = table.getVisibleLeafColumns().length
  const listMode = isMobile && !!props.mobileView
  const rows = table.getRowModel().rows

  return (
    <div className="flex flex-col gap-3">
      {props.toolbar && <div className="flex flex-wrap items-center gap-2">{props.toolbar(table)}</div>}
      {listMode ? (
        <div className={cn('rounded-md border transition-opacity', isFetching && !isLoading && 'opacity-70')}>
          {isLoading ? (
            <div className="flex flex-col gap-3 p-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : error ? (
            <ErrorState error={error} onRetry={props.onRetry} />
          ) : rows.length === 0 ? (
            (props.empty ?? <EmptyState description="試著調整搜尋或篩選條件" />)
          ) : (
            props.mobileView!(rows.map((r) => r.original))
          )}
        </div>
      ) : (
        <div className={cn('rounded-md border transition-opacity', isFetching && !isLoading && 'opacity-70')}>
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((h) => (
                    <TableHead key={h.id} style={h.column.id === 'select' ? { width: 32 } : undefined}>
                      {h.isPlaceholder ? null : flexRender(h.column.columnDef.header, h.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: Math.min(pageSize, 8) }, (_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: colCount }, (_, j) => (
                      <TableCell key={j}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : error ? (
                <TableRow>
                  <TableCell colSpan={colCount}>
                    <ErrorState error={error} onRetry={props.onRetry} />
                  </TableCell>
                </TableRow>
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={colCount}>{props.empty ?? <EmptyState description="試著調整搜尋或篩選條件" />}</TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() ? 'selected' : undefined}
                    className={props.onRowClick ? 'focus-visible:bg-muted/50 cursor-pointer outline-none' : undefined}
                    onClick={() => props.onRowClick?.(row.original)}
                    tabIndex={props.onRowClick ? 0 : undefined}
                    onKeyDown={
                      props.onRowClick
                        ? (e) => {
                            // 只處理列本身取得焦點時；列內的勾選框、按鈕維持原本行為
                            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
                            e.preventDefault()
                            props.onRowClick?.(row.original)
                          }
                        : undefined
                    }
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}
      <DataTablePagination
        page={params.page ?? 1}
        pageSize={pageSize}
        total={total}
        selected={Object.keys(rowSelection).length}
        onChange={onParamsChange}
      />
    </div>
  )
}
