/**
 * Branded primitive types — see CLAUDE.md "Type Safety Rules".
 *
 * A branded type is a primitive intersected with a unique phantom tag so the compiler rejects
 * cross-assignment between values that share the same underlying primitive (e.g. a CampaignStatus
 * can never be passed where a MappingStatus is expected). The brand is erased at compile time, so
 * there is zero runtime cost.
 *
 * Grep this file before adding a new brand to avoid duplicates. Extend freely.
 */
export type Brand<T, B extends string> = T & { readonly __brand: B };

export type CampaignStatus = Brand<string, "CampaignStatus">;

export type MappingGeneration = Brand<number, "MappingGeneration">;

export type TenantId = Brand<string, "TenantId">;

export type CampaignNumber = Brand<string, "CampaignNumber">;

export type AttendanceRegisterId = Brand<string, "AttendanceRegisterId">;

export type IndividualId = Brand<string, "IndividualId">;

export type MdmsSchemaCode = Brand<string, "MdmsSchemaCode">;

export type AppModuleName = Brand<string, "AppModuleName">;

export type BoundaryCode = Brand<string, "BoundaryCode">;

export type IntegratedTaskCode = Brand<string, "IntegratedTaskCode">;

/** Code the field app saves on a delivery: the task code, plus the round for tasks with several rounds. */
export type InterventionCode = Brand<string, "InterventionCode">;

export type HierarchyType = Brand<string, "HierarchyType">;

export type ProjectTypeCode = Brand<string, "ProjectTypeCode">;

export type ProductVariantId = Brand<string, "ProductVariantId">;

export type EpochMs = Brand<number, "EpochMs">;
