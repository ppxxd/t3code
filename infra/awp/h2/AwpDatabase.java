import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;

/** Called by the future JVM host before exposing the AWP repository. */
public final class AwpDatabase {
    public static final int SCHEMA_VERSION = 1;

    private AwpDatabase() {}

    public static synchronized void initialize(Connection connection, Path migrations)
            throws SQLException, IOException {
        if (!connection.getMetaData().getDatabaseProductName().equals("H2")
                || !connection.getMetaData().getURL().startsWith("jdbc:h2:mem:")) {
            throw new SQLException("AWP requires an embedded H2 in-memory connection");
        }
        if (!connection.getAutoCommit()) {
            throw new SQLException("Initialize AWP before starting application transactions");
        }
        try (var statement = connection.createStatement()) {
            statement.execute("CREATE TABLE IF NOT EXISTS awp_schema_version "
                    + "(singleton INTEGER PRIMARY KEY CHECK (singleton = 1), version INTEGER NOT NULL)");
            try (var rows = statement.executeQuery("SELECT version FROM awp_schema_version WHERE singleton = 1")) {
                if (rows.next()) {
                    int version = rows.getInt(1);
                    if (version != SCHEMA_VERSION) {
                        throw new SQLException("Unsupported AWP database schema version: " + version);
                    }
                    return;
                }
            }
            // H2 DDL commits independently. Stamp the version last so partial initialization can retry.
            for (String sql : Files.readString(migrations.resolve("V001__awp.sql")).split(";")) {
                if (!sql.isBlank()) statement.execute(sql);
            }
            statement.executeUpdate("INSERT INTO awp_schema_version(singleton, version) VALUES (1, 1)");
        }
    }
}
