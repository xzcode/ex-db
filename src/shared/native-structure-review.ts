import type { ExtendedSqlKind } from './extended-sql'
export type NativeReviewAvailability='native'|'summary'|'unavailable'
export interface NativeReviewSection {
 availability:NativeReviewAvailability
 columns:string[]
 rows:(string|null)[][]
 note?:string
}
export interface NativeStructureReview {
 engine:ExtendedSqlKind
 schema:string
 entity:string
 objectType:'table'|'view'
 observedAt:number
 fields:NativeReviewSection
 indexes:NativeReviewSection
 constraints:NativeReviewSection
}
export type NativeStructureReviewOperation={action:'nativeSql.structureReview';database:string;entity:string}
export function detailedNativeReview(kind:ExtendedSqlKind){return kind==='postgresql'||kind==='oracle'||kind==='sqlserver'}
