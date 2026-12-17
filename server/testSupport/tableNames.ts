/**
 * MariaDB on Windows stores table names in lower case (`lower_case_table_names=1`), so a name read back
 * from `information_schema` has lost its capitals there. Compare `table.column` names through this, and
 * keep the original spelling for messages. Column names keep their capitals everywhere.
 */
export const tableColumnKey = (name: string): string => name.replace(/^[^.]+/, table => table.toLowerCase());
