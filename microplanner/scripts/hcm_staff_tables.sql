-- HCM's staff: who works in which boundary. Columns, types and keys as eGov's own migrations leave them, but only
-- what the tool reads: a copy needs no passwords, phone numbers or addresses. Created by scripts/demo_staff.py in
-- the schema "hcm", with invented people.
--
-- eg_hrms_employee, eg_hrms_jurisdiction: ../health-campaign-services/core-services/egov-hrms
-- eg_user, eg_userrole_v1:                github.com/egovernments/Digit-Core, egov-user

CREATE TABLE eg_hrms_employee (
    id               bigint NOT NULL,
    uuid             varchar(1024) NOT NULL,
    code             varchar(250),
    active           boolean,
    tenantId         varchar(250) NOT NULL,
    createdBy        varchar(250) NOT NULL,
    createdDate      bigint NOT NULL,
    CONSTRAINT pk_eghrms_employee PRIMARY KEY (uuid),
    CONSTRAINT uk_eghrms_employee_code UNIQUE (code, tenantId)
);

CREATE TABLE eg_hrms_jurisdiction (
    uuid             varchar(1024) NOT NULL,
    employeeId       varchar(1024) NOT NULL,
    hierarchy        varchar(250) NOT NULL,
    boundaryType     varchar(250) NOT NULL,
    boundary         varchar(250) NOT NULL,
    tenantId         varchar(250) NOT NULL,
    createdBy        varchar(250) NOT NULL,
    createdDate      bigint NOT NULL,
    isActive         boolean,
    CONSTRAINT pk_eghrms_jurisdiction PRIMARY KEY (uuid),
    CONSTRAINT fk_eghrms_jurisdiction_employeeid FOREIGN KEY (employeeId) REFERENCES eg_hrms_employee (uuid)
        ON DELETE CASCADE
);

CREATE TABLE eg_user (
    id               bigint NOT NULL,
    uuid             char(36),
    name             varchar(250),
    active           boolean,
    tenantId         varchar(256) NOT NULL,
    CONSTRAINT eg_user_pkey PRIMARY KEY (id, tenantId)
);

CREATE TABLE eg_userrole_v1 (
    role_code        varchar(50),
    role_tenantid    varchar(256),
    user_id          bigint,
    user_tenantid    varchar(256),
    CONSTRAINT fk_user_role_v1 FOREIGN KEY (user_id, user_tenantid) REFERENCES eg_user (id, tenantId)
);
