export const schemaModelActions=['schemaModel.catalog','schemaModel.read'] as const
export interface SchemaModelCatalogEntry {name:string;engine?:string}
export interface SchemaModelCatalog {tables:SchemaModelCatalogEntry[];offset:number;limit:number;hasMore:boolean}
export type SchemaModelOperation=
 | {action:'schemaModel.catalog';database:string;offset?:number;limit?:number;search?:string}
 | {action:'schemaModel.read';database:string;entities:string[];name?:string}
