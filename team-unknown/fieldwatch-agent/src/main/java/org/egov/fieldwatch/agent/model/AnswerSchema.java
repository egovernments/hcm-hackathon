package org.egov.fieldwatch.agent.model;

import jakarta.validation.constraints.NotEmpty;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.RecordComponent;
import java.lang.reflect.Type;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** The JSON schema of an answer, with its fields in the order of the record. A model writes them in that order, so it matters. */
public final class AnswerSchema {
    private AnswerSchema() {}

    /** For texts, whole numbers, yes or no, enums, lists and other records. */
    public static Map<String, Object> of(Type type) {
        if (type instanceof ParameterizedType list) return Map.of("type", "array", "items", of(list.getActualTypeArguments()[0]));
        Class<?> c = (Class<?>) type;
        if (c == String.class) return Map.of("type", "string");
        if (c == Integer.class) return Map.of("type", "integer");
        if (c == Boolean.class) return Map.of("type", "boolean");
        if (c.isEnum()) return Map.of("type", "string", "enum", Arrays.stream(c.getEnumConstants()).map(Object::toString).toList());
        Map<String, Object> fields = new LinkedHashMap<>();
        for (RecordComponent part : c.getRecordComponents()) {
            Map<String, Object> schema = new LinkedHashMap<>(of(part.getGenericType()));
            // A small model likes to answer with an empty list, because that is the shortest answer.
            if (part.getAccessor().isAnnotationPresent(NotEmpty.class)) schema.put("minItems", 1);
            fields.put(part.getName(), schema);
        }
        return Map.of("type", "object", "additionalProperties", false, "required", List.copyOf(fields.keySet()), "properties", fields);
    }
}
