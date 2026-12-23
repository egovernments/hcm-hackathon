package org.egov.fieldwatch.web.models;

import org.egov.common.contract.request.RequestInfo;

/** Every request body carries a RequestInfo, with the token in it. */
public interface RequestInfoHolder {
    RequestInfo getRequestInfo();
}
