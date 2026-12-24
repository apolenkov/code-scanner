export const CachePermissionsNotice = ({
  warning,
}: {
  readonly warning: boolean | undefined;
}): React.JSX.Element | null =>
  warning === true ? (
    <p role="status" aria-live="polite" className="mt-3 text-sm text-accent">
      Cache directory permissions could not be restricted to 0700. Check the cache directory
      permissions.
    </p>
  ) : null;
