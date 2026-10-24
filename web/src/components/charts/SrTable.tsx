import type { ReactNode } from 'react';

export interface SrTableProps {
  caption: string;
  columns: string[];
  rows: string[][];
}

/** Visually hidden data table: the accessible twin of a chart. */
export function SrTable({ caption, columns, rows }: SrTableProps): ReactNode {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r[0] ?? ''}-${i}`}>{r.map((cell, j) => (j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>))}</tr>
        ))}
      </tbody>
    </table>
  );
}
