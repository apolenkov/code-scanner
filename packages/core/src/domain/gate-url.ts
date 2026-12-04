/** True when an operator-supplied endpoint carries userinfo (any '@' in
 * the authority, even an empty `user@`), a query or a fragment. The gate
 * address is stored verbatim in the scan request and in the portable
 * findings database, so a planted `user:pass@` or `?token=` would leak
 * into history; such addresses are rejected at intake instead of being
 * rewritten (rewriting would shift the run identity). An unparseable value
 * is not this function's concern. */
export const hasUserinfoQueryOrFragment = (raw: string): boolean =>
  URL.canParse(raw) &&
  // The parser drops tabs/newlines and treats '\' as '/', so do the same.
  /(?:^[a-z][a-z\d+.-]*:[/\\]*[^/\\?#]*@)|[?#]/i.test(
    raw.replaceAll(/[\t\n\r]/g, "").trim(),
  );

export const GATE_URL_PARTS_MESSAGE =
  "must not carry userinfo, query or fragment";
