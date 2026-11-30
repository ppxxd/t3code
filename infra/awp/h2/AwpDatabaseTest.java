import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;

public final class AwpDatabaseTest {
    public static void main(String[] args) throws Exception {
        var migrations = Path.of(args[0]);
        try (var connection = DriverManager.getConnection("jdbc:h2:mem:awp_bootstrap_test")) {
            AwpDatabase.initialize(connection, migrations);
            try (var statement = connection.createStatement()) {
                statement.executeUpdate("INSERT INTO awp_scope VALUES (REPEAT('a',64), 'private-test-scope')");
                statement.executeUpdate("INSERT INTO awp_event VALUES (REPEAT('b',64), REPEAT('a',64), 1, "
                        + "'TEST-1', 'issue_status_changed', 1, CURRENT_TIMESTAMP, NULL, 'internal', '{}', 0)");
                AwpDatabase.initialize(connection, migrations);
                try (var rows = statement.executeQuery("SELECT COUNT(*) FROM awp_event")) {
                    rows.next();
                    if (rows.getInt(1) != 1) throw new AssertionError("Repeated initialization lost data");
                }
                try {
                    statement.executeUpdate("INSERT INTO awp_event SELECT * FROM awp_event");
                    throw new AssertionError("Duplicate event IDs must be rejected");
                } catch (SQLException expected) {
                    if (!"23505".equals(expected.getSQLState())) throw expected;
                }
                statement.executeUpdate("UPDATE awp_schema_version SET version = 2");
                try {
                    AwpDatabase.initialize(connection, migrations);
                    throw new AssertionError("Future version must be rejected");
                } catch (SQLException expected) {
                    if (!expected.getMessage().contains("Unsupported AWP")) throw expected;
                }
            }
        }
        // A new database after restart starts empty and is initialized again.
        try (var connection = DriverManager.getConnection("jdbc:h2:mem:awp_bootstrap_test")) {
            var partial = Files.createTempDirectory("awp-h2-partial-");
            try {
                Files.writeString(partial.resolve("V001__awp.sql"),
                        "CREATE TABLE IF NOT EXISTS awp_scope(scope_id CHAR(64) PRIMARY KEY, scope_json CLOB NOT NULL); BROKEN SQL;");
                try {
                    AwpDatabase.initialize(connection, partial);
                    throw new AssertionError("Broken DDL must fail");
                } catch (SQLException expected) {
                    // The retry must finish the partial schema without dropping the existing table.
                }
                AwpDatabase.initialize(connection, migrations);
                try (var statement = connection.createStatement();
                     var rows = statement.executeQuery("SELECT COUNT(*) FROM awp_event")) {
                    rows.next();
                    if (rows.getInt(1) != 0) throw new AssertionError("In-memory data survived database restart");
                }
            } finally {
                Files.deleteIfExists(partial.resolve("V001__awp.sql"));
                Files.deleteIfExists(partial);
            }
        }
        System.out.println("H2 bootstrap: fresh schema, repeat, unique IDs, future version, partial retry, restart OK");
    }
}
