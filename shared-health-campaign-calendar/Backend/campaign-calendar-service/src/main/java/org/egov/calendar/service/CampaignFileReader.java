package org.egov.calendar.service;

import org.egov.calendar.exception.CustomException;
import org.egov.calendar.exception.ErrorCodes;
import org.egov.calendar.service.area.BoundaryFileReader;
import org.egov.calendar.web.models.AreaPathInput;
import org.egov.calendar.web.models.BoundaryRef;
import org.egov.calendar.web.models.CampaignDetails;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Reads a partner's campaign file (.csv or .xlsx), one campaign per row. The first row names the columns, in any
 * order; columns that are not known are ignored.
 */
public final class CampaignFileReader {

    public static final String SOURCE_SYSTEM = "CSV";
    public static final int MAX_ROWS = 200;
    public static final String TEMPLATE = "Campaign name,Campaign type,Start date,End date,Areas,Organisation,Owner email,Stage,Campaign id\r\n"
            + "Polio round 1,POLIO,2027-11-10,2027-11-14,Nigeria / Plateau / Jos North; Nigeria / Plateau / Bassa,"
            + "Example Health,planner@example.org,PLANNED,\r\n";

    private static final BoundaryFileReader.Limits LIMITS = new BoundaryFileReader.Limits(20L * 1024 * 1024, 1000, 100, true);
    private static final LocalDate EXCEL_DAY_ZERO = LocalDate.of(1899, 12, 30);

    enum Column {
        NAME("campaign name", "name"),
        TYPE("campaign type", "type", "category"),
        START("start date", "start"),
        END("end date", "end"),
        AREAS("areas", "area", "districts", "district"),
        AREA_CODES("area codes", "boundary codes"),
        ORGANISATION("organisation", "organization"),
        EMAIL("owner email", "email"),
        STAGE("stage"),
        ID("campaign id", "id"),
        SERIES("series id", "series");

        private final List<String> names;

        Column(String... names) {
            this.names = List.of(names);
        }

        static Column of(String header) {
            String h = header == null ? "" : header.trim().toLowerCase(Locale.ROOT).replace('_', ' ');
            return Arrays.stream(values()).filter(c -> c.names.contains(h)).findFirst().orElse(null);
        }
    }

    /** One row: a campaign, or what is wrong with it. */
    public record Entry(int row, String name, CampaignDetails details, Map<String, String> errors) {
    }

    /** How an id made for a row without one begins. */
    static final String MADE_ID = "CSV-";

    private CampaignFileReader() {
    }

    public static List<Entry> read(Path file, String fileName, String checkLevel, ZoneId zone) {
        List<List<String>> raw = BoundaryFileReader.readRows(file, fileName, LIMITS);
        if (raw.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE, "The file is empty");
        }
        Map<Column, Integer> columns = columns(raw.get(0));
        List<Entry> entries = new ArrayList<>();
        for (int i = 1; i < raw.size(); i++) {
            List<String> cells = raw.get(i);
            if (cells.stream().noneMatch(StringUtils::hasText)) {
                continue;
            }
            if (entries.size() == MAX_ROWS) {
                throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE,
                        "The file has more than " + MAX_ROWS + " campaigns. Split it into smaller files.");
            }
            entries.add(entry(i + 1, cells, columns, checkLevel, zone));
        }
        if (entries.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE, "The file has no campaigns below the first row");
        }
        return entries;
    }

    private static Map<Column, Integer> columns(List<String> header) {
        Map<Column, Integer> columns = new EnumMap<>(Column.class);
        for (int i = 0; i < header.size(); i++) {
            Column c = Column.of(header.get(i));
            if (c != null) {
                columns.putIfAbsent(c, i);
            }
        }
        List<String> missing = new ArrayList<>();
        for (Column c : List.of(Column.NAME, Column.TYPE, Column.START, Column.END)) {
            if (!columns.containsKey(c)) {
                missing.add(c.names.get(0));
            }
        }
        if (!columns.containsKey(Column.AREAS) && !columns.containsKey(Column.AREA_CODES)) {
            missing.add(Column.AREAS.names.get(0));
        }
        if (!missing.isEmpty()) {
            throw new CustomException(ErrorCodes.INVALID_CAMPAIGN_FILE, "The first row must name the columns. Missing: "
                    + String.join(", ", missing) + ". Download the template from /v1/campaign/import-template.csv");
        }
        return columns;
    }

    private static Entry entry(int row, List<String> cells, Map<Column, Integer> columns, String checkLevel, ZoneId zone) {
        Map<String, String> errors = new LinkedHashMap<>();
        String name = cell(cells, columns, Column.NAME);
        LocalDate start = date(cell(cells, columns, Column.START), "Start date", errors);
        LocalDate end = date(cell(cells, columns, Column.END), "End date", errors);
        String areas = cell(cells, columns, Column.AREAS);
        String codes = cell(cells, columns, Column.AREA_CODES);
        if (name == null) {
            errors.put(ErrorCodes.INVALID_CAMPAIGN_NAME, "Campaign name is empty");
        }
        if (cell(cells, columns, Column.TYPE) == null) {
            errors.put(ErrorCodes.INVALID_PROJECT_TYPE, "Campaign type is empty");
        }
        if (areas == null && codes == null) {
            errors.put(ErrorCodes.INVALID_BOUNDARIES, "Areas is empty. Write each place from the country down, "
                    + "with ; between places: Nigeria / Plateau / Jos North; Nigeria / Plateau / Bassa");
        }
        if (start != null && end != null && end.isBefore(start)) {
            errors.put(ErrorCodes.INVALID_DATES, "End date is before the start date");
        }
        if (!errors.isEmpty()) {
            return new Entry(row, name, null, errors);
        }
        CampaignDetails details = CampaignDetails.builder()
                .campaignName(name)
                .projectType(cell(cells, columns, Column.TYPE))
                .startDate(start.atStartOfDay(zone).toInstant().toEpochMilli())
                .endDate(end.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli() - 1)
                .organisationName(cell(cells, columns, Column.ORGANISATION))
                .ownerEmail(cell(cells, columns, Column.EMAIL))
                .stage(cell(cells, columns, Column.STAGE))
                .seriesId(cell(cells, columns, Column.SERIES))
                .sourceSystem(SOURCE_SYSTEM)
                .build();
        if (areas != null) {
            details.setAreas(split(areas, ";").stream()
                    .map(a -> AreaPathInput.builder().path(split(a, a.contains(" / ") ? " / " : "/")).build()).toList());
        } else {
            details.setBoundaries(split(codes, ";").stream()
                    .map(c -> BoundaryRef.builder().code(c).type(checkLevel).build()).toList());
        }
        String id = cell(cells, columns, Column.ID);
        details.setId(id != null ? id : madeId(details, areas != null ? areas : codes));
        return new Entry(row, name, details, errors);
    }

    /** The same row always gets the same id, so uploading a file twice doesn't add its campaigns twice. */
    private static String madeId(CampaignDetails d, String places) {
        String key = String.join("\n", String.valueOf(d.getOrganisationName()), d.getCampaignName(), d.getProjectType(),
                d.getStartDate().toString(), d.getEndDate().toString(), places).toLowerCase(Locale.ROOT);
        return MADE_ID + UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8));
    }

    private static LocalDate date(String value, String label, Map<String, String> errors) {
        if (value == null) {
            errors.put(ErrorCodes.INVALID_DATES, label + " is empty");
            return null;
        }
        try {
            // a date cell in .xlsx is saved as a number of days
            return value.matches("\\d{5}(\\.0+)?") ? EXCEL_DAY_ZERO.plusDays(Long.parseLong(value.substring(0, 5)))
                    : LocalDate.parse(value);
        } catch (DateTimeParseException e) {
            errors.put(ErrorCodes.INVALID_DATES, label + " '" + shortened(value) + "' is not a date. Write it as year-month-day: 2027-11-10");
            return null;
        }
    }

    private static List<String> split(String value, String separator) {
        return Arrays.stream(value.split(separator)).map(String::trim).filter(s -> !s.isEmpty()).toList();
    }

    private static String cell(List<String> cells, Map<Column, Integer> columns, Column c) {
        Integer i = columns.get(c);
        String v = i == null || i >= cells.size() || cells.get(i) == null ? "" : cells.get(i).replace("\u0000", "").trim();
        return v.isEmpty() ? null : v;
    }

    private static String shortened(String s) {
        return s.length() > 40 ? s.substring(0, 40) + "..." : s;
    }
}
