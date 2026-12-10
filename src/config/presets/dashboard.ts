import type { DashboardConfig } from '../types'

/** Yearly reports the dashboard keeps loaded unless the dashboard config says otherwise (SPEC "Limits"). */
export const DEFAULT_REPORT_LIMIT = 5

/** Pages and cards of the preset dashboards arrive with T4.8; until then the config holds only the defaults the library needs. */
export const DEFAULT_DASHBOARD: DashboardConfig = { report_limit: DEFAULT_REPORT_LIMIT }
