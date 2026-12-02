/**
 * Vyerna som frågorna och agenten går mot. All vy-SQL bor här, så att appen och testerna (som kör
 * riktig DuckDB-Wasm i Node) använder exakt samma text.
 *
 * Partitionsfilerna är handskrivna eller synkade och kan innehålla trasiga rader. Vyerna ska därför
 * hoppa över sådana rader i stället för att låta en enda av dem fälla varje fråga.
 */

const ATOM_COLUMNS = `{
  id: 'VARCHAR',
  stream: 'VARCHAR',
  start: 'VARCHAR',
  "end": 'VARCHAR',
  tz: 'VARCHAR',
  values: 'JSON',
  tags: 'JSON',
  note: 'VARCHAR',
  updated_at: 'VARCHAR',
  deleted_at: 'VARCHAR'
}`;

/** En tom vy med rätt kolumner, för när det inte finns några partitioner. */
const EMPTY_ACTIVE_ATOMS = `
CREATE OR REPLACE VIEW active_atoms AS
SELECT
  NULL::VARCHAR AS id,
  NULL::VARCHAR AS stream,
  NULL::TIMESTAMPTZ AS start,
  NULL::TIMESTAMPTZ AS "end",
  'Europe/Stockholm'::VARCHAR AS tz,
  '{}'::JSON AS values,
  '{}'::JSON AS tags,
  NULL::VARCHAR AS note,
  NULL::TIMESTAMPTZ AS updated_at,
  NULL::TIMESTAMPTZ AS deleted_at
WHERE FALSE`;

function sqlStringList(values: string[]): string {
  return values.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ');
}

/**
 * active_atoms: senaste raden per id, utan raderade poster.
 *
 * - ignore_errors hoppar över rader som inte är JSON; de blir rader med bara NULL, som filtreras bort.
 * - Rader utan id, stream eller giltig starttid är oanvändbara och utelämnas.
 * - Ogiltiga tider blir NULL i stället för ett fel. En saknad updated_at räknas som starttiden i
 *   resultatet, men förlorar mot varje rad med en giltig updated_at när det finns flera för ett id.
 * - values och tags som inte är objekt blir tomma objekt.
 * - En post räknas som raderad så snart senaste raden har något i deleted_at, även om värdet inte går
 *   att tolka som tid. En trasig raderingsstämpel ska inte återuppliva en post.
 * - En ogiltig tidszon byts mot Europe/Stockholm, annars fäller den daily_slices. timezone() tar
 *   zoner oavsett skiftläge, så jämförelsen med zonlistan görs på gemener. (TRY() hjälper inte:
 *   en okänd zon är ett Not implemented-fel som TRY inte fångar.)
 */
function activeAtomsView(files: string[]): string {
  return `
CREATE OR REPLACE VIEW active_atoms AS
WITH raw AS (
  SELECT *
  FROM read_json([${sqlStringList(files)}], format='newline_delimited', union_by_name=true,
    ignore_errors=true, columns=${ATOM_COLUMNS})
),
parsed AS (
  SELECT
    id,
    stream,
    TRY_CAST(start AS TIMESTAMPTZ) AS start,
    TRY_CAST(NULLIF("end", '') AS TIMESTAMPTZ) AS "end",
    CASE
      WHEN lower(tz) IN (SELECT lower(name) FROM pg_timezone_names()) THEN tz
      ELSE 'Europe/Stockholm'
    END AS tz,
    CASE WHEN json_type(values) = 'OBJECT' THEN values ELSE '{}'::JSON END AS values,
    CASE WHEN json_type(tags) = 'OBJECT' THEN tags ELSE '{}'::JSON END AS tags,
    note,
    TRY_CAST(updated_at AS TIMESTAMPTZ) AS updated_at,
    NULLIF(deleted_at, '') AS deleted_at
  FROM raw
),
valid AS (
  SELECT * FROM parsed WHERE id IS NOT NULL AND stream IS NOT NULL AND start IS NOT NULL
),
latest AS (
  SELECT
    id, stream, start, "end", tz, values, tags, note, updated_at, deleted_at
  FROM valid
  QUALIFY row_number() OVER (
    PARTITION BY id ORDER BY updated_at DESC NULLS LAST, start DESC
  ) = 1
)
SELECT
  id, stream, start, "end", tz, values, tags, note,
  COALESCE(updated_at, start) AS updated_at,
  TRY_CAST(deleted_at AS TIMESTAMPTZ) AS deleted_at
FROM latest
WHERE deleted_at IS NULL`;
}

/** metrics_long: ett mätvärde per rad. Värden som inte går att tolka som tal utelämnas. */
const METRICS_LONG_VIEW = `
CREATE OR REPLACE VIEW metrics_long AS
SELECT
  a.id,
  a.stream,
  a.start,
  a."end",
  a.tz,
  a.tags,
  m.key AS metric,
  TRY_CAST(m.value AS DOUBLE) AS value
FROM active_atoms a,
LATERAL json_each(a.values) AS m
WHERE TRY_CAST(m.value AS DOUBLE) IS NOT NULL`;

/** daily_slices: mätvärden klippta proportionellt över lokala midnätter i postens tidszon. */
const DAILY_SLICES_VIEW = `
CREATE OR REPLACE VIEW daily_slices AS
WITH spans AS (
  SELECT
    id,
    stream,
    tz,
    tags,
    metric,
    value,
    timezone(tz, start) AS local_start,
    timezone(tz, COALESCE("end", start)) AS local_end
  FROM metrics_long
)
SELECT
  id,
  stream,
  tz,
  tags,
  metric,
  day_start::DATE AS local_date,
  CASE
    WHEN local_end <= local_start THEN value
    ELSE value * (
      epoch(LEAST(local_end, day_start + INTERVAL 1 DAY) - GREATEST(local_start, day_start))
      / epoch(local_end - local_start)
    )
  END AS sliced_value
FROM spans,
UNNEST(
  generate_series(
    DATE_TRUNC('day', local_start),
    DATE_TRUNC('day', local_end),
    INTERVAL 1 DAY
  )
) AS gs(day_start)`;

/** Satserna som bygger om alla vyer, i den ordning de måste köras. `files` är filerna i DuckDB. */
export function viewStatements(files: string[]): string[] {
  return [
    files.length === 0 ? EMPTY_ACTIVE_ATOMS : activeAtomsView(files),
    METRICS_LONG_VIEW,
    DAILY_SLICES_VIEW,
  ];
}
