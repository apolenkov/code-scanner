// Empty-state table body shown when no findings match.
export const EmptyBody = ({
  columns,
  onClearFilters,
}: {
  readonly columns: number;
  readonly onClearFilters?: () => void;
}): React.JSX.Element => (
  <tbody className="max-sm:block">
    <tr className="max-sm:block">
      <td colSpan={columns} className="max-sm:block px-4 py-8 text-center text-sm text-zinc-300">
        No findings match the filter.
        {onClearFilters !== undefined && (
          <>
            {" "}
            <button
              type="button"
              onClick={onClearFilters}
              className="rounded border border-zinc-700 px-2 py-1 text-zinc-100 hover:bg-zinc-900"
            >
              Clear Filters
            </button>
          </>
        )}
      </td>
    </tr>
  </tbody>
);
