/**
 * A sortable records table on TanStack Table 9 (desktop and tablet). Each row opens its record:
 * the first column's cell renders a button (keyboard), and a click anywhere on the row does the same.
 */
import { createSortedRowModel, rowSortingFeature, sortFns, tableFeatures, useTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import type { ReactNode } from 'react';

export const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns });
export type Features = typeof features;

export function DataTable<T extends { documentId: string }>({
  data,
  columns,
  caption,
  initialSort,
  onOpen,
}: {
  data: T[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: ColumnDef<Features, T, any>[];
  caption: string;
  initialSort?: SortingState;
  onOpen: (row: T) => void;
}) {
  const table = useTable({ features, columns, data, getRowId: (r) => r.documentId, initialState: { sorting: initialSort ?? [] } });
  return (
    <div className="table-wrap">
      <table className="data middle food-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((h) => {
                const sorted = h.column.getIsSorted();
                const numeric = (h.column.columnDef.meta as { numeric?: boolean } | undefined)?.numeric;
                const label: ReactNode = <table.FlexRender header={h} />;
                return (
                  <th key={h.id} className={numeric ? 'r' : undefined} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined} scope="col">
                    {h.column.getCanSort() ? (
                      <button type="button" className="sort-btn" onClick={h.column.getToggleSortingHandler()}>
                        {label}
                        <span aria-hidden="true" className="sort-mark">
                          {sorted === 'asc' ? '↑' : sorted === 'desc' ? '↓' : ''}
                        </span>
                      </button>
                    ) : (
                      label
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="click-row" onClick={(e) => {
                const hit = (e.target as HTMLElement).closest('button, a, input');
                if (!hit || hit.hasAttribute('data-open')) onOpen(row.original);
              }}>
              {row.getAllCells().map((c) => {
                const numeric = (c.column.columnDef.meta as { numeric?: boolean } | undefined)?.numeric;
                return (
                  <td key={c.id} className={numeric ? 'r' : undefined}>
                    <table.FlexRender cell={c} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
