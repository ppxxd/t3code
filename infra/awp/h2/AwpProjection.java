import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.*;
import java.time.OffsetDateTime;
import java.util.*;

/** Private pipe protocol: tab-separated base64 UTF-8 fields; no network listener. */
public final class AwpProjection {
    private static String digest(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8)));
    }
    private static void execute(Connection db, String sql, Object... values) throws SQLException {
        try (var statement = db.prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            statement.executeUpdate();
        }
    }
    private static List<String> handle(Connection db, String[] fields) throws Exception {
        String action = fields[0];
        String scope = fields[1];
        String scopeId = digest(scope);
        if (action.equals("events") || action.equals("reviews") || action.equals("daily") || action.equals("backfills")) {
            String table = action.equals("events") ? "awp_event" : action.equals("reviews") ? "awp_review_artifact" : action.equals("daily") ? "awp_daily_snapshot" : "awp_backfill";
            String order = action.equals("daily") ? "snapshot_date" : action.equals("backfills") ? "from_at" : "projection_order";
            var result = new ArrayList<String>();
            try (var query = db.prepareStatement("SELECT payload_json FROM " + table
                    + " WHERE scope_id = ? ORDER BY " + order)) {
                query.setString(1, scopeId);
                try (var rows = query.executeQuery()) {
                    while (rows.next()) result.add(rows.getString(1));
                }
            }
            return result;
        }
        if (!action.equals("sync")) throw new IllegalArgumentException("Unknown projection command");
        db.setAutoCommit(false);
        try {
            execute(db, "MERGE INTO awp_scope KEY(scope_id) VALUES (?, ?)", scopeId, scope);
            // Replace one validated scope snapshot atomically; the journal owns conflict checks.
            execute(db, "DELETE FROM awp_event WHERE scope_id = ?", scopeId);
            execute(db, "DELETE FROM awp_review_artifact WHERE scope_id = ?", scopeId);
            execute(db, "DELETE FROM awp_daily_snapshot WHERE scope_id = ?", scopeId);
            execute(db, "DELETE FROM awp_backfill WHERE scope_id = ?", scopeId);
            int index = 2;
            int eventCount = Integer.parseInt(fields[index++]);
            for (int order = 0; order < eventCount; order++) {
                String id = fields[index++], entity = fields[index++], type = fields[index++];
                long revision = Long.parseLong(fields[index++]);
                var observed = OffsetDateTime.parse(fields[index++]);
                String occurred = fields[index++], sensitivity = fields[index++], payload = fields[index++];
                execute(db, "INSERT INTO awp_event(event_id,scope_id,schema_version,entity_id,event_type,"
                        + "revision,observed_at,occurred_at,sensitivity,payload_json,projection_order)"
                        + " VALUES (?,?,1,?,?,?,?,?,?,?,?)", id, scopeId, entity, type, revision,
                        observed, occurred.isEmpty() ? null : OffsetDateTime.parse(occurred), sensitivity, payload, order);
            }
            int reviewCount = Integer.parseInt(fields[index++]);
            for (int order = 0; order < reviewCount; order++) {
                String key = fields[index++], created = fields[index++], sensitivity = fields[index++], payload = fields[index++];
                execute(db, "INSERT INTO awp_review_artifact(artifact_id,scope_id,schema_version,created_at,"
                        + "sensitivity,payload_json,projection_order) VALUES (?,?,1,?,?,?,?)",
                        digest(key), scopeId, OffsetDateTime.parse(created), sensitivity, payload, order);
            }
            int snapshotCount = Integer.parseInt(fields[index++]);
            for (int i = 0; i < snapshotCount; i++) {
                String date = fields[index++], observed = fields[index++], sensitivity = fields[index++], payload = fields[index++];
                execute(db, "INSERT INTO awp_daily_snapshot(scope_id,snapshot_date,observed_at,sensitivity,payload_json) VALUES (?,?,?,?,?)",
                        scopeId, java.time.LocalDate.parse(date), OffsetDateTime.parse(observed), sensitivity, payload);
            }
            int backfillCount = Integer.parseInt(fields[index++]);
            for (int i = 0; i < backfillCount; i++) {
                String from = fields[index++], to = fields[index++], payload = fields[index++];
                execute(db, "INSERT INTO awp_backfill(scope_id,from_at,to_at,payload_json) VALUES (?,?,?,?)",
                        scopeId, OffsetDateTime.parse(from), OffsetDateTime.parse(to), payload);
            }
            if (index != fields.length) throw new IllegalArgumentException("Unexpected projection fields");
            db.commit();
            return List.of();
        } catch (Exception failure) {
            db.rollback();
            throw failure;
        } finally {
            db.setAutoCommit(true);
        }
    }
    private static String encode(String value) {
        return Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }
    public static void main(String[] args) throws Exception {
        try (var db = DriverManager.getConnection("jdbc:h2:mem:awp");
             var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
             var output = new PrintWriter(new OutputStreamWriter(System.out, StandardCharsets.UTF_8), true)) {
            AwpDatabase.initialize(db, Path.of(args[0]));
            output.println("ready");
            String line;
            while ((line = input.readLine()) != null) {
                try {
                    String[] fields = Arrays.stream(line.split("\t", -1))
                            .map(value -> new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8))
                            .toArray(String[]::new);
                    List<String> result = handle(db, fields);
                    output.println("ok" + (result.isEmpty() ? "" : "\t" + String.join("\t", result.stream().map(AwpProjection::encode).toList())));
                } catch (Exception failure) {
                    output.println("error\t" + encode(failure.getClass().getSimpleName()));
                }
            }
        }
    }
}
