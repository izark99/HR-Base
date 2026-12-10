declare const __HRBASE_LOCAL__: boolean | undefined
/** True only in test builds (HRBASE_PROBE=1) and unit tests; a production build always signs in against the server. */
export const LOCAL_MODE: boolean = typeof __HRBASE_LOCAL__ !== 'undefined' && __HRBASE_LOCAL__ === true
