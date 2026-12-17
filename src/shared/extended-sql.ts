/** B14 engines have independent drivers and dialects; these identifiers never alias MySQL. */
export const extendedSqlKinds = ['postgresql', 'oracle', 'sqlserver', 'dm', 'gaussdb', 'yashandb'] as const
export type ExtendedSqlKind = typeof extendedSqlKinds[number]
export function isExtendedSql(kind: unknown): kind is ExtendedSqlKind {
  return typeof kind === 'string' && (extendedSqlKinds as readonly string[]).includes(kind)
}
export interface ExtendedSqlOptions {
  /** Initial schema/owner. The configured database/service remains fixed for the session. */
  schema?: string
  /** Oracle service name (or SID when oracleSid is true). */
  serviceName?: string
  oracleSid?: boolean
  /** Optional Java executable and the official YashanDB JDBC JAR. */
  javaPath?: string
  jdbcJarPath?: string
  /** DM's native SSL certificate directory; never a substitute for verifying TLS identity. */
  dmSslPath?: string
}
