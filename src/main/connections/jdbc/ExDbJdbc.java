/* EX DB private JDBC worker. Build with javac --release 8.
 * Uses only java.sql; the official com.yashandb JDBC JAR is loaded at runtime.
 * Credentials arrive over stdin. No driver diagnostics reach stdout or stderr.
 */
import java.io.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.*;

public final class ExDbJdbc {
    private static final int VALUE_BYTES = 512 * 1024;
    private static final int INPUT_BYTES = 4 * 1024 * 1024;
    private static final PrintStream WIRE = System.out;
    private static final ExecutorService SQL = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean BUSY = new AtomicBoolean();
    private static volatile Connection connection;
    private static volatile Statement active;
    private static boolean transaction;
    private static final Pattern TEMPORAL = Pattern.compile("^(\\d{4}-\\d{2}-\\d{2})[ T](\\d{2}:\\d{2}:\\d{2})(?:\\.(\\d{1,9}))?(?: ?([+-]\\d{2}:\\d{2}))?$");

    public static void main(String[] args) throws Exception {
        PrintStream quiet = new PrintStream(new OutputStream() { public void write(int b) {} }, true, "UTF-8");
        System.setOut(quiet);
        System.setErr(quiet);
        try {
            for (;;) {
                String line = readLine(System.in);
                if (line == null) break;
                final Map<String,Object> input = object(Json.parse(line));
                final Object id = input.get("id");
                if ("cancel".equals(input.get("kind"))) {
                    Statement statement = active;
                    if (statement != null) try { statement.cancel(); } catch (SQLException ignored) {}
                    continue;
                }
                if (!BUSY.compareAndSet(false, true)) { respond(id, null, new SafeError("SESSION_BUSY: YashanDB")); continue; }
                SQL.execute(new Runnable() {
                    public void run() {
                        try { respond(id, execute(input), null); }
                        catch (Throwable error) { respond(id, null, error); }
                        finally { BUSY.set(false); }
                    }
                });
            }
        } finally {
            // EOF follows termination of the owning Node process. Do not wait
            // for a blocked JDBC call: OS socket teardown rolls back open work.
            SQL.shutdownNow();
            System.exit(0);
        }
    }

    private static Object execute(Map<String,Object> input) throws Exception {
        String kind = text(input.get("kind"));
        if ("init".equals(kind)) return open(object(input.get("config")));
        if (connection == null || connection.isClosed()) throw new SafeError("SESSION_CLOSED: YashanDB");
        if ("query".equals(kind)) return query(object(input.get("request")));
        if ("begin".equals(kind)) {
            if (transaction) throw new SafeError("SESSION_BUSY: YashanDB transaction already active");
            connection.setAutoCommit(false);
            try (Statement statement = connection.createStatement()) {
                statement.execute(Boolean.TRUE.equals(input.get("readOnly")) ? "SET TRANSACTION READ ONLY" : "SET TRANSACTION READ WRITE");
            } catch (Exception error) { connection.rollback(); connection.setAutoCommit(true); throw error; }
            transaction = true;
        } else if ("commit".equals(kind)) {
            connection.commit(); transaction = false; connection.setAutoCommit(true);
        } else if ("rollback".equals(kind)) {
            connection.rollback(); transaction = false; connection.setAutoCommit(true);
        } else if ("close".equals(kind)) {
            try { if (transaction) connection.rollback(); } finally { connection.close(); connection = null; }
        } else throw new SafeError("INVALID_INPUT: Unknown JDBC operation");
        return null;
    }

    private static String open(Map<String,Object> config) throws Exception {
        if (connection != null) throw new SafeError("SESSION_BUSY: YashanDB already initialized");
        String host = text(config.get("host"));
        String database = text(config.get("database"));
        if (database.isEmpty()) database = "yashan";
        if (!host.matches("[A-Za-z0-9_.:-]{1,255}") || !database.matches("[A-Za-z0-9_$.-]{1,255}")) throw new SafeError("INVALID_INPUT: Invalid YashanDB host or database name");
        int port = bounded(config.get("port"), 1688, 1, 65535);
        int timeout = bounded(config.get("timeoutMs"), 10000, 1, 600000);
        Properties settings = new Properties();
        settings.setProperty("user", text(config.get("username")));
        settings.setProperty("password", text(config.get("password")));
        settings.setProperty("connectTimeout", Integer.toString((timeout + 999) / 1000));
        settings.setProperty("loginTimeout", Integer.toString((timeout + 999) / 1000));
        settings.setProperty("socketTimeout", "60");
        settings.setProperty("loggerLevel", "OFF");
        settings.setProperty("logUnclosedConnections", "false");
        settings.setProperty("failover", "off");
        settings.setProperty("failoverType", "none");
        settings.setProperty("allowMultiStmt", "false");
        settings.setProperty("mapDateToTimestamp", "true");
        settings.setProperty("autoCommit", "true");
        Class.forName("com.yashandb.jdbc.Driver");
        DriverManager.setLoginTimeout((timeout + 999) / 1000);
        connection = DriverManager.getConnection("jdbc:yasdb://" + (host.indexOf(':') >= 0 ? "[" + host + "]" : host) + ":" + port + "/" + database, settings);
        settings.clear(); config.remove("password");
        try {
            session("NLS_DATE_FORMAT", "YYYY-MM-DD HH24:MI:SS");
            session("NLS_TIMESTAMP_FORMAT", "YYYY-MM-DD HH24:MI:SS.FF9");
            session("NLS_TIMESTAMP_TZ_FORMAT", "YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM");
            session("NLS_NUMERIC_CHARACTERS", ".,");
            String schema = text(config.get("schema"));
            if (!schema.isEmpty()) {
                if (schema.length() > 128 || schema.indexOf('\0') >= 0) throw new SafeError("INVALID_INPUT: Invalid YashanDB schema");
                try (Statement statement = connection.createStatement()) { statement.execute("ALTER SESSION SET CURRENT_SCHEMA = \"" + schema.replace("\"", "\"\"") + "\""); }
            }
            return connection.getMetaData().getDatabaseProductVersion();
        } catch (Exception error) { connection.close(); connection = null; throw error; }
    }

    private static void session(String name, String value) throws SQLException {
        try (Statement statement = connection.createStatement()) { statement.execute("ALTER SESSION SET " + name + "='" + value + "'"); }
    }

    private static Map<String,Object> query(Map<String,Object> request) throws Exception {
        String sql = text(request.get("sql"));
        if (sql.isEmpty() || sql.length() > 1024 * 1024) throw new SafeError("INVALID_INPUT: Invalid JDBC SQL length");
        int maxRows = bounded(request.get("maxRows"), 500, 1, 10000);
        int maxBytes = bounded(request.get("maxBytes"), 2 * 1024 * 1024, 1024, 16 * 1024 * 1024);
        int timeout = bounded(request.get("timeoutMs"), 30000, 1, 600000);
        List<Object> parameters = list(request.get("parameters"));
        if (parameters.size() > 10000) throw new SafeError("LIMIT_EXCEEDED: Too many JDBC parameters");
        Map<String,Object> output = map("columns", new ArrayList<Object>(), "rows", new ArrayList<Object>());
        try (PreparedStatement statement = connection.prepareStatement(sql, ResultSet.TYPE_FORWARD_ONLY, ResultSet.CONCUR_READ_ONLY)) {
            active = statement;
            statement.setFetchSize(1);
            statement.setMaxRows(maxRows + 1);
            statement.setQueryTimeout((timeout + 999) / 1000);
            for (int index = 0; index < parameters.size(); index++) {
                Object value = parameters.get(index);
                if (value == null) statement.setNull(index + 1, Types.NULL);
                else if (value instanceof String) statement.setString(index + 1, (String)value);
                else if (value instanceof Boolean) statement.setBoolean(index + 1, (Boolean)value);
                else if (value instanceof BigDecimal) statement.setBigDecimal(index + 1, (BigDecimal)value);
                else throw new SafeError("INVALID_INPUT: Invalid JDBC scalar parameter");
            }
            if (!statement.execute()) {
                int affected = statement.getUpdateCount();
                if (affected >= 0) output.put("affectedRows", affected);
                return output;
            }
            try (ResultSet rows = statement.getResultSet()) {
                ResultSetMetaData metadata = rows.getMetaData();
                int count = metadata.getColumnCount();
                if (count > 1000) throw new SafeError("LIMIT_EXCEEDED: Too many JDBC result columns");
                List<Object> columns = list(output.get("columns"));
                int[] types = new int[count];
                String[] names = new String[count];
                for (int index = 0; index < count; index++) {
                    types[index] = metadata.getColumnType(index + 1);
                    names[index] = metadata.getColumnTypeName(index + 1);
                    Map<String,Object> column = map("name", metadata.getColumnLabel(index + 1), "type", names[index]);
                    if (binary(types[index])) column.put("binary", true);
                    columns.add(column);
                }
                int bytes = Json.stringify(columns).getBytes(StandardCharsets.UTF_8).length;
                if (bytes > maxBytes) throw new SafeError("LIMIT_EXCEEDED: JDBC metadata exceeds result budget");
                List<Object> values = list(output.get("rows"));
                while (rows.next()) {
                    if (values.size() >= maxRows) { output.put("truncated", true); break; }
                    List<Object> row = new ArrayList<Object>();
                    try {
                        for (int index = 0; index < count; index++) row.add(value(rows, index + 1, types[index], names[index]));
                    } catch (ValueLimit ignored) { output.put("truncated", true); break; }
                    int size = Json.stringify(row).getBytes(StandardCharsets.UTF_8).length + 1;
                    if (bytes + size > maxBytes) { output.put("truncated", true); break; }
                    bytes += size; values.add(row);
                }
            }
            if (statement.getMoreResults() || statement.getUpdateCount() >= 0) throw new SafeError("UNSUPPORTED_TYPE: Multiple JDBC result sets require separate queries");
            return output;
        } finally { active = null; }
    }

    private static boolean binary(int type) { return type == Types.BINARY || type == Types.VARBINARY || type == Types.LONGVARBINARY || type == Types.BLOB; }
    private static Object value(ResultSet rows, int index, int type, String name) throws Exception {
        if (binary(type)) {
            InputStream stream = rows.getBinaryStream(index);
            if (stream == null) return null;
            try { return map("binary", Base64.getEncoder().encodeToString(readBytes(stream))); }
            finally { stream.close(); }
        }
        if (type == Types.CLOB || type == Types.NCLOB || type == Types.LONGVARCHAR || type == Types.LONGNVARCHAR) {
            Reader reader = rows.getCharacterStream(index);
            if (reader == null) return null;
            try {
                StringBuilder out = new StringBuilder(); char[] chunk = new char[4096]; int length;
                while ((length = reader.read(chunk)) != -1) { out.append(chunk, 0, length); if (out.length() > VALUE_BYTES) throw new ValueLimit(); }
                return boundedString(out.toString());
            } finally { reader.close(); }
        }
        if (type == Types.BOOLEAN || type == Types.BIT) { boolean value = rows.getBoolean(index); return rows.wasNull() ? null : value; }
        if (type == Types.ARRAY || type == Types.STRUCT || type == Types.REF || type == Types.JAVA_OBJECT || type == Types.OTHER) throw new SafeError("UNSUPPORTED_TYPE: Explicitly convert JDBC object values to text");
        String value = rows.getString(index);
        if (value == null) return null;
        if (type == Types.DATE || type == Types.TIMESTAMP || type == Types.TIMESTAMP_WITH_TIMEZONE || name.toUpperCase(Locale.ROOT).contains("TIMESTAMP")) {
            Matcher match = TEMPORAL.matcher(value);
            if (!match.matches()) throw new SafeError("UNSUPPORTED_TYPE: JDBC temporal format cannot be preserved safely");
            String fraction = match.group(3), offset = match.group(4);
            if (type == Types.DATE && "DATE".equalsIgnoreCase(name)) value = match.group(1) + " " + match.group(2);
            else {
                if (fraction == null) fraction = "";
                while (fraction.length() < 9) fraction += "0";
                value = match.group(1) + " " + match.group(2) + "." + fraction + (offset == null ? "" : " " + offset);
            }
        }
        return boundedString(value);
    }
    private static String boundedString(String value) throws ValueLimit { if (value.getBytes(StandardCharsets.UTF_8).length > VALUE_BYTES) throw new ValueLimit(); return value; }
    private static byte[] readBytes(InputStream input) throws IOException, ValueLimit {
        ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] buffer = new byte[4096]; int length;
        while ((length = input.read(buffer)) != -1) { if (out.size() + length > VALUE_BYTES) throw new ValueLimit(); out.write(buffer, 0, length); }
        return out.toByteArray();
    }
    private static String readLine(InputStream input) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(); int next;
        while ((next = input.read()) != -1 && next != '\n') { if (bytes.size() >= INPUT_BYTES) throw new IOException(); bytes.write(next); }
        return next == -1 && bytes.size() == 0 ? null : new String(bytes.toByteArray(), StandardCharsets.UTF_8);
    }
    private static void respond(Object id, Object value, Throwable error) {
        Map<String,Object> response = map("id", id, "ok", error == null);
        if (error == null) response.put("value", value);
        else if (error instanceof SafeError) response.put("error", error.getMessage());
        else if (error instanceof ClassNotFoundException) response.put("error", "JDBC_MISSING: The selected JAR does not contain the official YashanDB driver");
        else {
            response.put("error", "DATABASE_ERROR: YashanDB JDBC operation failed");
            response.put("code", error instanceof SQLException ? Integer.toString(((SQLException)error).getErrorCode()) : "JDBC_ERROR");
        }
        synchronized (WIRE) { WIRE.println(Json.stringify(response)); WIRE.flush(); }
    }
    private static String text(Object value) { return value instanceof String ? (String)value : ""; }
    @SuppressWarnings("unchecked") private static Map<String,Object> object(Object value) throws SafeError {
        if (!(value instanceof Map)) throw new SafeError("INVALID_INPUT: Expected JDBC object"); return (Map<String,Object>)value;
    }
    @SuppressWarnings("unchecked") private static List<Object> list(Object value) throws SafeError {
        if (value == null) return new ArrayList<Object>();
        if (!(value instanceof List)) throw new SafeError("INVALID_INPUT: Expected JDBC array"); return (List<Object>)value;
    }
    private static int bounded(Object value, int fallback, int min, int max) throws SafeError {
        if (value == null) return fallback;
        try { int n = ((BigDecimal)value).intValueExact(); if (n >= min && n <= max) return n; } catch (RuntimeException ignored) {}
        throw new SafeError("INVALID_INPUT: Invalid JDBC numeric limit");
    }
    private static Map<String,Object> map(Object... pairs) {
        Map<String,Object> result = new LinkedHashMap<String,Object>();
        for (int i = 0; i < pairs.length; i += 2) result.put((String)pairs[i], pairs[i + 1]); return result;
    }
    private static final class ValueLimit extends Exception {}
    private static final class SafeError extends Exception { SafeError(String message) { super(message); } }

    /** Bounded JSON codec for our scalar/array/object IPC contract. */
    private static final class Json {
        private final String text; private int position;
        private Json(String text) { this.text = text; }
        static Object parse(String input) throws IOException { Json parser = new Json(input); Object value = parser.read(0); parser.space(); if (parser.position != input.length()) throw new IOException(); return value; }
        private void space() { while (position < text.length() && Character.isWhitespace(text.charAt(position))) position++; }
        private char next() throws IOException { if (position >= text.length()) throw new IOException(); return text.charAt(position++); }
        private Object read(int depth) throws IOException {
            if (depth > 20) throw new IOException(); space(); char start = next();
            if (start == '"') return string();
            if (start == '{') {
                Map<String,Object> result = new LinkedHashMap<String,Object>(); space();
                if (position < text.length() && text.charAt(position) == '}') { position++; return result; }
                for (;;) { space(); if (next() != '"') throw new IOException(); String key = string(); space(); if (next() != ':') throw new IOException(); result.put(key, read(depth + 1)); space(); char end = next(); if (end == '}') return result; if (end != ',') throw new IOException(); }
            }
            if (start == '[') {
                List<Object> result = new ArrayList<Object>(); space();
                if (position < text.length() && text.charAt(position) == ']') { position++; return result; }
                for (;;) { result.add(read(depth + 1)); space(); char end = next(); if (end == ']') return result; if (end != ',') throw new IOException(); }
            }
            if (start == 'n' && literal("ull")) return null;
            if (start == 't' && literal("rue")) return true;
            if (start == 'f' && literal("alse")) return false;
            int begin = position - 1;
            while (position < text.length() && "0123456789+-.eE".indexOf(text.charAt(position)) >= 0) position++;
            try { return new BigDecimal(text.substring(begin, position)); } catch (RuntimeException error) { throw new IOException(); }
        }
        private boolean literal(String end) { if (!text.startsWith(end, position)) return false; position += end.length(); return true; }
        private String string() throws IOException {
            StringBuilder result = new StringBuilder();
            for (;;) {
                char c = next(); if (c == '"') return result.toString(); if (c < 32) throw new IOException();
                if (c == '\\') {
                    c = next();
                    switch (c) {
                        case 'b': c = '\b'; break; case 'f': c = '\f'; break; case 'n': c = '\n'; break; case 'r': c = '\r'; break; case 't': c = '\t'; break;
                        case 'u': if (position + 4 > text.length()) throw new IOException(); try { c = (char)Integer.parseInt(text.substring(position, position + 4), 16); } catch (NumberFormatException error) { throw new IOException(); } position += 4; break;
                        case '"': case '\\': case '/': break; default: throw new IOException();
                    }
                }
                result.append(c);
            }
        }
        static String stringify(Object value) {
            if (value == null) return "null";
            if (value instanceof Boolean || value instanceof Number) return value.toString();
            if (value instanceof String) {
                StringBuilder out = new StringBuilder("\"");
                for (char c : ((String)value).toCharArray()) {
                    if (c == '"' || c == '\\') out.append('\\').append(c);
                    else if (c < 32) out.append(String.format("\\u%04x", (int)c));
                    else out.append(c);
                }
                return out.append('"').toString();
            }
            StringBuilder out = new StringBuilder();
            if (value instanceof Map) {
                out.append('{'); boolean first = true;
                for (Map.Entry<?,?> entry : ((Map<?,?>)value).entrySet()) { if (!first) out.append(','); first = false; out.append(stringify(entry.getKey().toString())).append(':').append(stringify(entry.getValue())); }
                return out.append('}').toString();
            }
            if (value instanceof List) {
                out.append('['); boolean first = true;
                for (Object item : (List<?>)value) { if (!first) out.append(','); first = false; out.append(stringify(item)); }
                return out.append(']').toString();
            }
            throw new IllegalArgumentException();
        }
    }
}
