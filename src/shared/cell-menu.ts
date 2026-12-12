import type {GridSelection} from './grid-copy'
import type {MongoGridType} from './mongo-grid-draft'
export type GridMenuAction='add'|'view'|'edit'|'duplicate'|'delete'|'empty'|'null'|'unset'|'type'|'uuid'|'uuid-compact'|'field-editor'|'foreign-key'|'profile'|'copy-value'|'copy-name'|'copy-document'|'copy-json'|'copy-csv'|'copy-tsv-names'|'copy-tsv-data'|'copy-tsv-both'|'copy-insert'|'copy-update'|'paste'|'save-data'|'toggle-filter'|'filter'|'filter-ne'|'filter-lt'|'filter-lte'|'filter-gt'|'filter-gte'|'filter-null'|'filter-not-null'|'filter-exists'|'filter-missing'|'filter-custom'|'sort-asc'|'sort-desc'|'remove-sort'|'clear-sort'|'clear-filter'|'refresh'
export type GridMenuCan=(action:GridMenuAction,row:number,field?:string)=>boolean
export interface GridMenuRequest{action:GridMenuAction;row:number;field?:string;type?:MongoGridType;selection?:GridSelection;text?:string}
