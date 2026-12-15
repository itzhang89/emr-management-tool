import { useCatalogLevel } from "@/components/catalog/CatalogWorkspace";
import { Database, Info, Table2 } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { buildCreateTableDdl } from "@/services/glueTableDdl";
import { CatalogRow, DdlMenuItem } from "@/components/catalog/CatalogRow";
import { CatalogToolbar } from "@/components/catalog/CatalogToolbar";
import { useGlueDatabases, useGlueTable, useGlueTables } from "@/hooks/useGlue";
import { useT } from "@/i18n";

/**
 * The Glue catalog tree: two levels (databases, then a database's tables),
 * built from the shared catalogue chrome — [`CatalogToolbar`] and
 * [`CatalogRow`] — with Glue's own data hooks and metadata buttons.
 *
 * What is Glue's alone stays here: which hook supplies each level, and the
 * "you are inside X" band with its own details button.
 */
export function CatalogTree({
  viewDatabase,
  selectedDatabase,
  selectedTable,
  onFocusDatabase,
  onExitDatabase,
  onOpenS3,
  onSelectTable,
  onShowDatabaseMetadata,
  onShowTableMetadata,
  onRefresh,
  onCollapse,
  collapseShortcut
}: {
  viewDatabase?: string;
  selectedDatabase?: string;
  selectedTable?: string;
  onFocusDatabase: (databaseName: string) => void;
  onExitDatabase: () => void;
  onOpenS3?: (uri: string) => void;
  onSelectTable: (databaseName: string, tableName: string, forceNew?: boolean) => void;
  onShowDatabaseMetadata: (databaseName: string) => void;
  onShowTableMetadata: (databaseName: string, tableName: string) => void;
  onRefresh: () => void;
  onCollapse?: () => void;
  collapseShortcut?: string;
}) {
  const t = useT();
  const databases = useGlueDatabases();

  const activeDatabase = viewDatabase;
  const tables = useGlueTables(activeDatabase);
  const listing = activeDatabase ? tables : databases;
  const { filter, setFilter, ref } = useCatalogLevel(JSON.stringify([activeDatabase]), listing.isLoading);

  const filteredDatabases = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const list = databases.data ?? [];
    if (!needle) return list;
    return list.filter((database) => database.name.toLowerCase().includes(needle));
  }, [databases.data, filter]);

  const filteredTables = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const list = tables.data ?? [];
    if (!needle) return list;
    return list.filter((table) => table.name.toLowerCase().includes(needle));
  }, [tables.data, filter]);

  const enterDatabase = (databaseName: string) => {
    onFocusDatabase(databaseName);
  };

  const exitDatabase = () => {
    onExitDatabase();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <CatalogToolbar
        backLabel={activeDatabase ? t("Back to databases") : undefined}
        onBack={exitDatabase}
        filter={filter}
        onFilterChange={setFilter}
        filterPlaceholder={t(activeDatabase ? "Filter tables" : "Filter databases")}
        onRefresh={onRefresh}
        refreshing={listing.isFetching}
        onCollapse={onCollapse}
        collapseShortcut={collapseShortcut}
      />

      <div ref={ref} className="workspace-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden text-xs">
        {activeDatabase ? (
          <DatabaseTablesView
            databaseName={activeDatabase}
            tables={filteredTables}
            loading={tables.isLoading}
            error={tables.error}
            selectedDatabase={selectedDatabase}
            selectedTable={selectedTable}
            onOpenS3={onOpenS3}
            onSelectTable={onSelectTable}
            onShowDatabaseMetadata={onShowDatabaseMetadata}
            onShowTableMetadata={onShowTableMetadata}
          />
        ) : (
          <DatabaseListView
            databases={filteredDatabases}
            loading={databases.isLoading}
            error={databases.error}
            onEnterDatabase={enterDatabase}
            onShowDatabaseMetadata={onShowDatabaseMetadata}
          />
        )}
      </div>
      {listing.data && (
        <div className="border-t p-2 text-xs text-muted-foreground">
          {t("{count} items", { count: activeDatabase ? filteredTables.length : filteredDatabases.length })}
        </div>
      )}
    </div>
  );
}

function DatabaseListView({
  databases,
  loading,
  error,
  onEnterDatabase,
  onShowDatabaseMetadata
}: {
  databases: Array<{ name: string }>;
  loading: boolean;
  error: unknown;
  onEnterDatabase: (name: string) => void;
  onShowDatabaseMetadata: (name: string) => void;
}) {
  const t = useT();
  if (loading) return <p className="p-2 text-xs text-muted-foreground">{t("Loading databases...")}</p>;
  if (error) return <p className="p-2 text-xs text-destructive">Failed to load databases.</p>;
  if (databases.length === 0)
    return <p className="p-2 text-xs text-muted-foreground">{t("No databases found.")}</p>;

  return (
    <ul className="p-1">
      {databases.map((database) => (
        <li key={database.name}>
          <CatalogRow
            name={database.name}
            emphasis
            icon={<Database className="size-3.5 shrink-0 text-muted-foreground" />}
            onSelect={() => onEnterDatabase(database.name)}
            infoLabel={t("Show details for {name}", { name: database.name })}
            infoTooltip={t("Database details")}
            onShowInfo={() => onShowDatabaseMetadata(database.name)}
          />
        </li>
      ))}
    </ul>
  );
}

function DatabaseTablesView({
  databaseName,
  tables,
  loading,
  error,
  selectedDatabase,
  selectedTable,
  onOpenS3,
  onSelectTable,
  onShowDatabaseMetadata,
  onShowTableMetadata
}: {
  databaseName: string;
  tables: Array<{ name: string }>;
  loading: boolean;
  error: unknown;
  selectedDatabase?: string;
  selectedTable?: string;
  onOpenS3?: (uri: string) => void;
  onSelectTable: (databaseName: string, tableName: string, forceNew?: boolean) => void;
  onShowDatabaseMetadata: (databaseName: string) => void;
  onShowTableMetadata: (databaseName: string, tableName: string) => void;
}) {
  const t = useT();
  return (
    <div>
      {/* Which database these tables belong to, and its own details button —
          the one piece of the drill-down that has no analogue elsewhere. */}
      <div className="group sticky top-0 z-10 flex h-8 items-center gap-1 border-b bg-muted px-1.5 text-xs font-medium text-muted-foreground">
        <div title={databaseName} className="min-w-0 flex-1 truncate px-1">
          <Database className="mr-1 inline size-3" />
          {databaseName}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              aria-label={t("Show details for {name}", { name: databaseName })}
              onClick={() => onShowDatabaseMetadata(databaseName)}
            >
              <Info className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("Database details")}</TooltipContent>
        </Tooltip>
      </div>
      {loading ? <p className="p-2 text-xs text-muted-foreground">{t("Loading tables...")}</p> : null}
      {error ? <p className="p-2 text-xs text-destructive">Failed to load tables.</p> : null}
      {!loading && tables.length === 0 ? (
        <p className="p-2 text-xs text-muted-foreground">{t("No tables in this database.")}</p>
      ) : null}
      <ul className="p-1">
        {tables.map((table) => (
          <li key={table.name}>
            <CatalogRow
              name={table.name}
              selected={selectedDatabase === databaseName && selectedTable === table.name}
              icon={<Table2 className="size-3.5 shrink-0" />}
              onSelect={() => onSelectTable(databaseName, table.name)}
              menu={<GlueTableMenu database={databaseName} name={table.name} onOpenS3={onOpenS3} />}
              qualified={databaseName + "." + table.name}
              onNewQuery={() => onSelectTable(databaseName, table.name, true)}
              infoLabel={t("Show details for {name}", { name: table.name })}
              infoTooltip={t("Table details")}
              onShowInfo={() => onShowTableMetadata(databaseName, table.name)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function GlueTableMenu({
  database,
  name,
  onOpenS3
}: {
  database: string;
  name: string;
  onOpenS3?: (uri: string) => void;
}) {
  const t = useT();
  const { data } = useGlueTable({ databaseName: database, tableName: name });
  if (!data) return null;
  const location = data.location;
  return (
    <>
      {data.columns.length > 0 && <DdlMenuItem ddl={buildCreateTableDdl(data)} />}
      {location?.startsWith("s3://") && onOpenS3 && (
        <ContextMenuItem onSelect={() => onOpenS3(location)}>{t("Open in S3 Browser")}</ContextMenuItem>
      )}
    </>
  );
}
