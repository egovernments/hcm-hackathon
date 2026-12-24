-- The HCM tables the tool reads, as eGov's own migrations leave them (columns, types and keys), for a computer
-- without HCM. Created by scripts/load_hcm_tables.py in the schema "hcm"; not part of our own tables (Alembic).
--
-- boundary_hierarchy, boundary, boundary_relationship: github.com/egovernments/Digit-Core, boundary-service
-- message:                                             github.com/egovernments/Digit-Core, egov-localization
-- address, household, facility:                        ../health-campaign-services/health-services
--
-- Left out on purpose: household_member and individual. They are about people, and the tool never needs them (D8).
-- The staff is in hcm_staff_tables.sql.

CREATE TABLE boundary_hierarchy (
    id                varchar(64),
    tenantId          varchar(64) NOT NULL,
    hierarchyType     varchar(64) NOT NULL,
    boundaryHierarchy jsonb NOT NULL,
    createdTime       bigint,
    createdBy         varchar(64),
    lastModifiedTime  bigint,
    lastModifiedBy    varchar(64),
    CONSTRAINT pk_boundary_hierarchy PRIMARY KEY (id),
    CONSTRAINT uk_boundary_hierarchy UNIQUE (tenantId, hierarchyType)
);

CREATE TABLE boundary (
    id                varchar(64) PRIMARY KEY,
    tenantId          varchar(64) NOT NULL,
    code              varchar(64) NOT NULL,
    geometry          jsonb,
    additionalDetails jsonb,
    createdTime       bigint NOT NULL,
    createdBy         varchar(64) NOT NULL,
    lastModifiedTime  bigint,
    lastModifiedBy    varchar(64),
    CONSTRAINT unique_code_tenantId UNIQUE (code, tenantId)
);

CREATE TABLE boundary_relationship (
    id                        varchar(64),
    tenantId                  varchar(64) NOT NULL,
    code                      varchar(64) NOT NULL,
    hierarchyType             varchar(64) NOT NULL,
    boundaryType              varchar(64) NOT NULL,
    parent                    varchar(64),
    ancestralMaterializedPath text,
    createdTime               bigint,
    createdBy                 varchar(64),
    lastModifiedTime          bigint,
    lastModifiedBy            varchar(64),
    CONSTRAINT uk_boundary_relationship UNIQUE (id),
    CONSTRAINT pk_boundary_relationship PRIMARY KEY (tenantId, code, hierarchyType)
);

CREATE TABLE message (
    id               varchar(512) NOT NULL PRIMARY KEY,
    locale           varchar(255) NOT NULL,
    code             varchar(255) NOT NULL,
    message          varchar(500) NOT NULL,
    tenantId         varchar(256) NOT NULL,
    module           varchar(255) NOT NULL,
    createdBy        bigint NOT NULL,
    createdDate      timestamp NOT NULL DEFAULT now(),
    lastModifiedBy   bigint,
    lastModifiedDate timestamp,
    CONSTRAINT unique_message_entry UNIQUE (tenantId, locale, module, code)
);

CREATE TABLE address (
    id                varchar(64),
    tenantId          varchar(1000),
    doorNo            varchar(64),
    latitude          double precision,
    longitude         double precision,
    locationAccuracy  int,
    type              varchar(64),
    addressLine1      varchar(256),
    addressLine2      varchar(256),
    landmark          varchar(256),
    city              varchar(256),
    pincode           varchar(64),
    buildingName      varchar(256),
    street            varchar(256),
    localityCode      varchar(256),
    clientReferenceId varchar(64) UNIQUE,
    CONSTRAINT uk_address_id PRIMARY KEY (id)
);
CREATE INDEX idx_localityCode ON address (localityCode);

CREATE TABLE household (
    id                     varchar(64),
    tenantId               varchar(1000),
    clientReferenceId      varchar(1000),
    numberOfMembers        integer,
    addressId              varchar(1000),
    additionalDetails      jsonb,
    createdBy              varchar(64),
    lastModifiedBy         varchar(64),
    createdTime            bigint,
    lastModifiedTime       bigint,
    rowVersion             bigint,
    isDeleted              boolean,
    clientCreatedTime      bigint,
    clientLastModifiedTime bigint,
    clientCreatedBy        varchar(64),
    clientLastModifiedBy   varchar(64),
    householdType          varchar(64) NOT NULL DEFAULT 'FAMILY',
    CONSTRAINT uk_household_id PRIMARY KEY (id),
    CONSTRAINT uk_household_client_reference_id UNIQUE (clientReferenceId)
);
CREATE INDEX idx_household_tenantId_isDeleted_addressId ON household (tenantId, isDeleted, addressId);

CREATE TABLE facility (
    id                varchar(64),
    tenantId          varchar(1000),
    isPermanent       boolean,
    name              varchar(2000),
    usage             varchar(200),
    storageCapacity   bigint,
    addressId         varchar(64),
    additionalDetails jsonb,
    createdBy         varchar(64),
    createdTime       bigint,
    lastModifiedBy    varchar(64),
    lastModifiedTime  bigint,
    rowVersion        bigint,
    isDeleted         boolean,
    clientReferenceId varchar(64) UNIQUE,
    CONSTRAINT pk_facility_id PRIMARY KEY (id)
);
