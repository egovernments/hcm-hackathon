package org.egov.calendar.repository;

import org.springframework.jdbc.core.PreparedStatementSetter;

import java.sql.Types;
import java.util.List;

/** A query argument bound as a PostgreSQL array (for "= ANY(?)"), so large lists stay one parameter. */
record SqlArray(String sqlType, Object[] values) {

    /** Binds args in order; SqlArray values become java.sql.Array; null is sent as SQL NULL. */
    static PreparedStatementSetter binder(List<Object> args) {
        return ps -> {
            for (int i = 0; i < args.size(); i++) {
                Object arg = args.get(i);
                if (arg == null) {
                    ps.setNull(i + 1, Types.NULL);
                } else if (arg instanceof SqlArray array) {
                    ps.setArray(i + 1, ps.getConnection().createArrayOf(array.sqlType(), array.values()));
                } else {
                    ps.setObject(i + 1, arg);
                }
            }
        };
    }

    static SqlArray ofText(List<String> values) {
        return new SqlArray("text", values.toArray());
    }
}
