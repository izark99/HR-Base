declare const __DUCKDB_VERSION__: string

/** Same-origin URLs of the DuckDB-WASM eh bundle. The version in the path makes them cacheable forever. */
export function engineBundle() {
  const base = `/engine/${__DUCKDB_VERSION__}`
  return { mainModule: `${base}/duckdb-eh.wasm`, mainWorker: `${base}/duckdb-browser-eh.worker.js` }
}
